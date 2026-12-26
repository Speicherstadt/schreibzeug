import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { unzipSync } from "fflate";
import {
  collectErrors,
  createDocument,
  expectEditorReady,
  menuEntry,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
} from "./app";
import { documentXml, paragraphTexts, partXml } from "./docx";

/**
 * Die Mobilansicht zeigt keine Kopf- und Fußzeilen (word/Editor/Layout/ReadView.js IsHeaders). Der Cursor bleibt
 * deshalb nie darin: Man tippte ins Unsichtbare, und nach Enter fiel der Editor aus (#580).
 */

const choose = async (page: Page, menu: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: menu, exact: true }).click();
  await menuEntry(page.getByRole("menu", { name: menu }), entry).click();
};

const openWith = async (page: Page, testInfo: TestInfo, entry: string) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createDocument(page, "Brief");
  await expectEditorReady(page, errors);
  await choose(page, "Einfügen", entry);
  await page.keyboard.type("Rand");
  return errors;
};

/** Was in der gespeicherten Datei im Text steht und was in Kopf- und Fußzeilen. */
const storedText = async (page: Page) => {
  await save(page);
  const docx = await storedDocx(page, openFileId(page));
  const margins = Object.keys(unzipSync(docx)).filter((name) => /^word\/(header|footer)\d*\.xml$/.test(name));
  return {
    text: paragraphTexts(documentXml(docx)),
    margins: margins.flatMap((name) => paragraphTexts(partXml(docx, name))).join(""),
  };
};

/** Die Engine fragt erst nach dem Setzen, was unter der Maus liegt; dabei fiel sie aus. */
const expectRunning = async (page: Page, errors: string[]) => {
  await page.waitForTimeout(1_000);
  await expect(page.getByTestId("editor-status")).not.toHaveText("Fehler im Editor");
  expect(errors).toEqual([]);
};

for (const entry of ["Kopfzeile bearbeiten", "Fußzeile bearbeiten"])
  test(`switching to the mobile view leaves “${entry}”`, async ({ page }, testInfo) => {
    const errors = await openWith(page, testInfo, entry);
    await choose(page, "Ansicht", "Mobilansicht");
    await page.keyboard.press("Enter");
    await page.keyboard.type("weiter");
    await expectRunning(page, errors);
    expect(await storedText(page)).toEqual({ text: ["weiter"], margins: "Rand" });
  });

test("undoing a change of the header in the mobile view leaves the cursor in the text", async ({
  page,
}, testInfo) => {
  const errors = await openWith(page, testInfo, "Kopfzeile bearbeiten");
  await choose(page, "Ansicht", "Mobilansicht");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Enter");
  await page.keyboard.type("weiter");
  await expectRunning(page, errors);
  const { text, margins } = await storedText(page);
  expect(text).toEqual(["weiter"]);
  expect("Rand").toContain(margins);
});

test("finding text of the header in the mobile view does not let it be overwritten", async ({
  page,
}, testInfo) => {
  const errors = await openWith(page, testInfo, "Kopfzeile bearbeiten");
  await choose(page, "Ansicht", "Mobilansicht");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("Rand");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await expect(page.frameLocator('[data-testid="engine-frame"]').locator("#area_id")).toBeFocused();
  await page.keyboard.type("weiter");
  await expectRunning(page, errors);
  expect(await storedText(page)).toEqual({ text: ["weiter"], margins: "Rand" });
});

test("the search goes on past text of the header in the mobile view, back and forth", async ({
  page,
}, testInfo) => {
  const errors = await openWith(page, testInfo, "Kopfzeile bearbeiten");
  await choose(page, "Ansicht", "Mobilansicht");
  await page.keyboard.type("Rand im Text");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("Rand");
  const result = page.getByTestId("search-result");
  // Vom Cursor am Ende des Textes aus kommt zuerst die Kopfzeile.
  await expect(result).toHaveText("2 von 2");
  for (const key of ["Enter", "Shift+Enter"])
    for (const position of ["1 von 2", "2 von 2", "1 von 2", "2 von 2"]) {
      await page.keyboard.press(key);
      await expect(result).toHaveText(position);
    }
  await expectRunning(page, errors);
});
