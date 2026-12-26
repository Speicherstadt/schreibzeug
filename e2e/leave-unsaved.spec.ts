import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openAs, openFileId, openOwnFolder, save } from "./app";
import { partXml } from "./docx";
import { E2E_KONTEXT_URL } from "./kontext";
import {
  browserBack,
  clickBack,
  closeFromMenu,
  countUploads,
  EDITORS,
  NOTE,
  OPEN_CELL,
  PDF_FIELD,
  status,
  typeNote,
  typeWord,
  WORD,
} from "./leave";
import { E2E_LOCAL_ROOT, E2E_LOCAL_TOKEN, E2E_LOCAL_URL } from "./local";
import { openField } from "./pdf-page";
import { goTo } from "./sheet";
import { test } from "./test";

/** Wer gleich nach dem Tippen geht, verliert nichts: Der Editor speichert zuerst (#323). */

const inFolder = (page: Page) => page.getByRole("button", { name: "Neuer Ordner" });

for (const editor of EDITORS)
  test(`${editor.name}, tippen und sofort „Zurück“, die Eingabe ist gespeichert`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    const uploads = countUploads(page);
    await editor.type(page);
    await clickBack(page);
    await expect(inFolder(page)).toBeVisible();
    expect(uploads).toHaveLength(1);
    // Beim Gehen schon gespeichert, nicht erst danach.
    expect(await editor.stored(page, fileId)).toContain("Neu");
  });

for (const editor of [WORD, NOTE])
  for (const [way, leave] of [
    ["„Datei → Schließen“", closeFromMenu],
    ["Zurück im Browser", browserBack],
  ] as const)
    test(`${editor.name}, tippen und sofort ${way}, die Eingabe ist gespeichert`, async ({
      page,
    }, testInfo) => {
      await openOwnFolder(page, testInfo);
      await editor.open(page);
      const fileId = openFileId(page);
      await editor.type(page);
      await leave(page);
      await expect(inFolder(page)).toBeVisible();
      await expect(page).toHaveURL(/\/folders\//);
      expect(await editor.stored(page, fileId)).toContain("Neu");
      // Der Verlauf stimmt noch: Vorwärts führt wieder in die Datei.
      if (leave === browserBack) {
        await page.evaluate(() => history.forward());
        await expect(page).toHaveURL(new RegExp(`/edit/${fileId}`));
      }
    });

for (const editor of [WORD, NOTE])
  test(`${editor.name}, tippen und eine ältere Version ansehen, die Eingabe ist gespeichert`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    await editor.type(page);
    await save(page);
    await page.getByRole("banner").getByRole("button", { name: "Versionen" }).click();
    const view = page.getByRole("dialog").getByRole("link", { name: "Version 1 ansehen" });
    await expect(view).toBeVisible();
    await page.keyboard.press("Escape");
    await (editor === WORD ? typeWord(page, "Letzte") : typeNote(page, "Letzte"));
    await page.getByRole("banner").getByRole("button", { name: "Versionen" }).click();
    await view.click();
    await expect(page.getByRole("region", { name: "Ältere Version" })).toBeVisible();
    expect(await editor.stored(page, fileId)).toContain("Letzte");
  });

test("Seitenwechsel aus Kontext: Die Eingabe ist gespeichert", async ({ page }) => {
  await page.goto(`${E2E_KONTEXT_URL}/login?return=/health`);
  await page.getByLabel("E-Mail bei Kontext").fill(`gehen-${Date.now()}@weber.test`);
  await page.getByRole("button", { name: "Bei Kontext anmelden" }).click();
  await page.goto(`${E2E_KONTEXT_URL}/host`);
  const app = page.frameLocator("iframe[title=Dokumente]");
  await app.getByRole("button", { name: "Neu", exact: true }).click();
  await app.getByRole("menuitem", { name: "Textdatei" }).click();
  await app.getByLabel("Name der Textdatei").fill("Aus Kontext");
  await app.getByRole("button", { name: "Anlegen und öffnen" }).click();
  await app.getByTestId("text-editor").locator(".cm-content").click();
  await page.keyboard.type("Neu");
  await page.evaluate(() =>
    (window as unknown as { tell: (m: unknown) => void }).tell({ type: "navigate", path: "/recent" }),
  );
  await expect(app.getByRole("heading", { name: "Zuletzt" })).toBeVisible();
  await app.getByRole("link", { name: "Aus Kontext.txt" }).click();
  await expect(app.getByTestId("text-editor").locator(".cm-content")).toHaveText("Neu");
});

test.describe("im lokalen Modus", () => {
  test.use({ baseURL: E2E_LOCAL_URL });
  for (const [kind, file, type, textOf] of [
    [
      "Dokument",
      "Brief.docx",
      typeWord,
      (bytes: Uint8Array) => partXml(new Uint8Array(bytes), "word/document.xml"),
    ],
    ["Textdatei", "Brief.txt", typeNote, (bytes: Uint8Array) => new TextDecoder().decode(bytes)],
  ] as const)
    test(`${kind}, tippen und sofort „Zurück“, die Eingabe steht in der Datei`, async ({
      page,
    }, testInfo) => {
      const folder = `Gehen ${kind} ${testInfo.retry} ${testInfo.repeatEachIndex}`;
      await mkdir(join(E2E_LOCAL_ROOT, folder), { recursive: true });
      await page.goto(`/api/local/unlock?token=${E2E_LOCAL_TOKEN}`);
      await page.getByRole("link", { name: folder, exact: true }).click();
      await createFile(page, kind, "Brief");
      if (kind === "Dokument") await expectEditorReady(page, collectErrors(page));
      await type(page);
      await clickBack(page);
      await expect(inFolder(page)).toBeVisible();
      expect(textOf(await readFile(join(E2E_LOCAL_ROOT, folder, file)))).toContain("Neu");
    });
});

test("Offener Text in Zelle und PDF-Feld gilt als nicht gespeichert", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await OPEN_CELL.open(page);
  await OPEN_CELL.type(page);
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  await clickBack(page);
  await PDF_FIELD.open(page);
  await PDF_FIELD.type(page);
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
});

test("Wer nichts geändert hat, geht ohne zu warten, und es gibt keine neue Version", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  for (const [editor, look] of [
    [WORD, async () => {}],
    [OPEN_CELL, () => goTo(page, "A1").then(() => page.keyboard.press("F2"))],
    [PDF_FIELD, () => openField(page, { name: "name", at: [240, 716] })],
    [NOTE, async () => {}],
  ] as const) {
    await editor.open(page);
    await look();
    const uploads = countUploads(page);
    const start = Date.now();
    await clickBack(page);
    await expect(page.getByTestId("engine-frame").or(page.getByTestId("text-editor"))).toHaveCount(0);
    expect(Date.now() - start).toBeLessThan(1_000);
    await expect(inFolder(page)).toBeVisible();
    expect(uploads).toEqual([]);
  }
});

test("Hat nur jemand anderes etwas geändert, geht man ohne zu warten und ohne neue Version", async ({
  page,
  browser,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await WORD.open(page);
  const { page: other } = await openAs(browser, page.url(), testInfo);
  await expectEditorReady(other, collectErrors(other));
  // Die andere Person kann nicht speichern, damit ihre Änderung offen bleibt.
  await other.route("**/content*", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 500 }) : route.fallback(),
  );
  await other.bringToFront();
  await typeWord(other);
  await page.bringToFront();
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  const uploads = countUploads(page);
  await clickBack(page);
  await expect(inFolder(page)).toBeVisible();
  expect(uploads).toEqual([]);
});
