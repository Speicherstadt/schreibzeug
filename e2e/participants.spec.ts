import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { cuttableConnection } from "./connection";
import { expectFailed, failEngine } from "./engine-failure";
import { secondPerson, shareWith } from "./share";

/** Wer die Datei sonst noch offen hat, im Kopf des Editors (#151). */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

const whoIsIn = (page: Page) => page.getByRole("button", { name: /^In der Datei:/ });
const list = (page: Page) => page.getByRole("list", { name: "In der Datei" });

const uploadAndOpen = (name: string) => async (page: Page) => {
  await upload(page, testFile(name), name);
  await page.getByRole("link", { name, exact: true }).click();
};

/** Anna öffnet eine Datei und teilt sie mit Ben; beide haben sie offen, jeder mit eigenem Konto und Browser. */
const openTogether = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  right: "Darf bearbeiten" | "Darf ansehen",
  openFile: (page: Page) => Promise<void>,
): Promise<Page> => {
  await openOwnFolder(page, testInfo);
  await openFile(page);
  await expectEditorReady(page, collectErrors(page));
  await expect(whoIsIn(page)).toBeHidden();
  const ben = await secondPerson(browser, testInfo);
  await shareWith(page, ben.email, right);
  await ben.page.goto(page.url());
  await expectEditorReady(ben.page, collectErrors(ben.page));
  return ben.page;
};

const expectToSeeEachOther = async (anna: Page, ben: Page) => {
  await expect(whoIsIn(anna)).toHaveAccessibleName(/^In der Datei: Ben Krämer ?BK$/, { timeout: 30_000 });
  await expect(whoIsIn(ben)).toHaveAccessibleName(/^In der Datei: Anna Berger ?AB$/, { timeout: 30_000 });
};

/**
 * Wie viele Verbindungen die Engine in ihrer Teilnehmerliste hat (common/docscoapi.js `_countUsers`; word/api.js legt
 * die API auf `window.editor`). Nur der Test schaut dorthin.
 */
const engineConnections = async (page: Page): Promise<number> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const { editor } = window as unknown as {
      editor?: { CoAuthoringApi: { _CoAuthoringApi: { _countUsers: number } } };
    };
    return editor?.CoAuthoringApi._CoAuthoringApi._countUsers ?? 0;
  });
};

const backgroundOf = (element: Element) => getComputedStyle(element).backgroundColor;

test("each sees the other in the header, once for two tabs, and nobody once they have left", async ({
  page,
  browser,
}, testInfo) => {
  const ben = await openTogether(page, browser, testInfo, "Darf bearbeiten", uploadAndOpen("hello.docx"));
  await expectToSeeEachOther(page, ben);
  const circle = whoIsIn(page).getByTitle("Ben Krämer");
  await expect(circle).toHaveText("BK");

  // Der Kreis hat die Farbe, in der die Engine Bens Cursor zeichnet; das Schild daran bekommt sie von ihr.
  await ben.bringToFront();
  await ben.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await ben.keyboard.press("End");
  const label = page.getByTestId("cursor-labels").getByText("Ben Krämer", { exact: true });
  await expect(label).toBeVisible({ timeout: 30_000 });
  expect(await circle.evaluate(backgroundOf)).toBe(await label.evaluate(backgroundOf));

  // Ben in einem zweiten Tab: drei Verbindungen in Annas Engine, in ihrem Kopf weiter eine Person.
  const benAgain = await ben.context().newPage();
  await benAgain.goto(page.url());
  await expectEditorReady(benAgain, collectErrors(benAgain));
  await expect.poll(() => engineConnections(page), { timeout: 30_000 }).toBe(3);
  await page.bringToFront();
  await whoIsIn(page).click();
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  await expect(whoIsIn(page)).toHaveAccessibleName(/^In der Datei: Ben Krämer ?BK$/);

  await ben.context().close();
  await expect(whoIsIn(page)).toBeHidden({ timeout: 30_000 });
});

test("someone who may only look appears as a viewer", async ({ page, browser }, testInfo) => {
  const ben = await openTogether(page, browser, testInfo, "Darf ansehen", uploadAndOpen("hello.docx"));
  await expect(whoIsIn(page)).toHaveAccessibleName(/^In der Datei: Ben Krämer \(nur ansehen\) ?BK$/, {
    timeout: 30_000,
  });
  await expect(whoIsIn(ben)).toHaveAccessibleName(/^In der Datei: Anna Berger ?AB$/, { timeout: 30_000 });

  // Mit der Tastatur auf und zu; der Fokus bleibt auf dem Knopf.
  await page.bringToFront();
  await whoIsIn(page).focus();
  await page.keyboard.press("Enter");
  await expect(list(page)).toMatchAriaSnapshot(`
    - list "In der Datei":
      - listitem: Ben Krämer nur ansehen
  `);
  await page.keyboard.press("Escape");
  await expect(list(page)).toBeHidden();
  await expect(whoIsIn(page)).toBeFocused();

  expect(await violations(page, "header")).toEqual([]);

  // Bei erzwungenen Farben fehlt die Fläche, dann zeigt ein Rand den Kreis.
  await page.emulateMedia({ forcedColors: "active" });
  const border = await whoIsIn(page)
    .getByTitle("Ben Krämer (nur ansehen)")
    .evaluate((element) => {
      const { borderTopColor, borderTopWidth } = getComputedStyle(element);
      return { borderTopColor, borderTopWidth };
    });
  expect(border).toEqual({ borderTopColor: expect.not.stringContaining("rgba"), borderTopWidth: "1px" });
});

test("nobody is shown while the connection is lost, and they are back with it", async ({
  page,
  browser,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  const ben = await openTogether(page, browser, testInfo, "Darf bearbeiten", uploadAndOpen("hello.docx"));
  await expectToSeeEachOther(page, ben);
  await connection.cut();
  await expect(whoIsIn(page)).toBeHidden();
  await expect(whoIsIn(ben)).toBeHidden({ timeout: 30_000 });
  await connection.restore();
  await expectToSeeEachOther(page, ben);
});

test("after the engine failed nobody is shown, as nobody tells it any more who leaves", async ({
  page,
  browser,
}, testInfo) => {
  const ben = await openTogether(page, browser, testInfo, "Darf bearbeiten", uploadAndOpen("hello.docx"));
  await expectToSeeEachOther(page, ben);
  await failEngine(page);
  await expectFailed(page);
  await expect(whoIsIn(page)).toBeHidden();
  await expect(whoIsIn(ben)).toBeHidden({ timeout: 30_000 });
});

test("on a phone the button has a finger's size, the list fits and the document stays in place", async ({
  page,
  browser,
}, testInfo) => {
  const ben = await openTogether(page, browser, testInfo, "Darf bearbeiten", uploadAndOpen("hello.docx"));
  await expectToSeeEachOther(page, ben);
  await page.bringToFront();
  await page.setViewportSize({ width: 360, height: 740 });
  const documentTop = async () => (await page.getByTestId("engine-frame").boundingBox())?.y;
  const topWithBen = await documentTop();
  await expect
    .poll(async () => {
      const box = await whoIsIn(page).boundingBox();
      return box && Math.min(box.width, box.height);
    })
    .toBeGreaterThanOrEqual(44);
  await whoIsIn(page).click();
  await expect(list(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await ben.context().close();
  await expect(whoIsIn(page)).toBeHidden({ timeout: 30_000 });
  expect(await documentTop()).toBe(topWithBen);
});

const OTHER_EDITORS = {
  spreadsheet: (page: Page) => createFile(page, "Tabelle", "Zusammen"),
  presentation: (page: Page) => createFile(page, "Präsentation", "Zusammen"),
  PDF: uploadAndOpen("formular.pdf"),
};

for (const [kind, openFile] of Object.entries(OTHER_EDITORS)) {
  test(`each sees the other in the header of a ${kind}`, async ({ page, browser }, testInfo) => {
    const ben = await openTogether(page, browser, testInfo, "Darf bearbeiten", openFile);
    await expectToSeeEachOther(page, ben);
  });
}
