import { expect, type Page } from "@playwright/test";
import { chooseImage, openAs } from "./app";
import { failEngine, notice } from "./engine-failure";
import {
  copyHtml,
  dropFile,
  EDITORS,
  engineFrame,
  frame,
  LOGO_URL,
  openNew,
  takesInput,
} from "./pasted-pictures";
import { solidPng } from "./png";
import { test } from "./test";

/** Ein Einfügen, das die Engine ablehnt oder bei dem sie ausfällt, hält niemanden auf (pasting.ts, #379). */

const [TEXT, , SHEET] = EDITORS;
const HTML = `<p>Davor</p><p><img src="${LOGO_URL}" width="60" height="40"></p><p>Danach</p>`;
const inserting = (page: Page) => page.getByRole("status").filter({ hasText: "Bilder werden eingefügt" });
/** So lange wartet pasting.ts höchstens auf das Ende eines Einfügens (`PASTE_END_LIMIT_MS`), dazu etwas Luft. */
const PASTE_ENDS_MS = 16_000;
type Place = { x: number; y: number };

/** Fügt Text mit Bild ein und hält das Hochladen auf, bis der Test es weiterlässt. */
const pasteAndHold = async (page: Page, at: Place) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route("**/api/files/*/media", async (route) => {
    await promise;
    await route.continue().catch(() => {});
  });
  await copyHtml(page, HTML);
  await frame(page).click({ position: at });
  await page.keyboard.press("Control+v");
  await expect(inserting(page)).toBeVisible();
  return resolve;
};

/** Lässt die Engine an der Antwort auf die Bilder scheitern. */
const breakOnAnswer = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { AscCommon } = window as unknown as { AscCommon: { g_oDocumentUrls: Record<string, unknown> } };
    AscCommon.g_oDocumentUrls.imagePath2Local = () => {
      throw new Error("Absichtlicher Fehler (E2E)");
    };
  });

const leave = async (page: Page) => {
  await page.getByRole("button", { name: "Zurück" }).click();
  await expect(frame(page)).toHaveCount(0, { timeout: 8_000 });
};

/** Zwei getrennte Bereiche der Tabelle; darin fügt sie nichts ein. */
const selectTwoRanges = async (page: Page) => {
  await frame(page).click({ position: { x: 300, y: 200 } });
  await frame(page).click({ position: { x: 600, y: 400 }, modifiers: ["Control"] });
};

for (const { kind, text } of EDITORS) {
  test(`${kind} – the engine breaks on the answer, and the editor says so`, async ({ page }, testInfo) => {
    await openNew(page, testInfo, kind);
    const go = await pasteAndHold(page, text);
    await breakOnAnswer(page);
    go();
    await expect(notice(page)).toBeVisible();
  });

  test(`${kind} – the engine fails meanwhile, and going back leads out at once`, async ({
    page,
  }, testInfo) => {
    await openNew(page, testInfo, kind);
    const go = await pasteAndHold(page, text);
    await failEngine(page);
    await expect(notice(page)).toBeVisible();
    await leave(page).finally(go);
  });
}

test("“Bild …” waiting for an engine that breaks keeps nobody in the editor", async ({ page }, testInfo) => {
  await openNew(page, testInfo, TEXT.kind);
  const go = await pasteAndHold(page, TEXT.text);
  await breakOnAnswer(page);
  const choose = async () => {
    await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
    await page.getByRole("menu", { name: "Einfügen" }).getByRole("menuitem", { name: "Bild …" }).click();
  };
  await chooseImage(page, choose, solidPng(30, 30, [0, 0, 200]));
  go();
  await expect(notice(page)).toBeVisible();
  await leave(page);
});

test("Tabelle – a paste into a cell someone else is writing in ends", async ({ page, browser }, testInfo) => {
  await openNew(page, testInfo, SHEET.kind);
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await frame(other).click({ position: SHEET.text });
  await other.keyboard.type("ich schreibe");
  await other.waitForTimeout(1500);
  await page.bringToFront();
  const go = await pasteAndHold(page, SHEET.text);
  go();
  await takesInput(page);
  await expect(inserting(page)).toHaveCount(0, { timeout: PASTE_ENDS_MS });
  await leave(page);
  await other.context().close();
});

test("Tabelle – a paste into two ranges, which it refuses, ends", async ({ page }, testInfo) => {
  await openNew(page, testInfo, SHEET.kind);
  await copyHtml(page, HTML);
  await selectTwoRanges(page);
  await page.keyboard.press("Control+v");
  await expect(inserting(page)).toBeVisible();
  await expect(inserting(page)).toHaveCount(0, { timeout: PASTE_ENDS_MS });
  await leave(page);
});

test("Tabelle – text it refused earlier does not hold up a picture dropped later", async ({
  page,
}, testInfo) => {
  await openNew(page, testInfo, SHEET.kind);
  await copyHtml(page, "<p>Nur Text</p>");
  await selectTwoRanges(page);
  await page.keyboard.press("Control+v");
  await frame(page).click({ position: { x: 300, y: 300 } });
  await dropFile(page, "logo.png", "image/png");
  await expect(inserting(page)).toBeVisible();
  await expect(inserting(page)).toHaveCount(0, { timeout: PASTE_ENDS_MS });
});
