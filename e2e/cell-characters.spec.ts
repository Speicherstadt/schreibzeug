import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
} from "./app";
import { partXml } from "./docx";
import { formulaBar, goTo } from "./sheet";

/** Zeichen über U+FFFF, in eine Zelle getippt: Die Engine schnitt sie ab (cell-text.ts, #539). */

const openNew = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Neu");
  await expectEditorReady(page, errors);
  await goTo(page, "B2");
};

const storedTexts = async (page: Page) => {
  await save(page);
  const strings = partXml(await storedDocx(page, openFileId(page)), "xl/sharedStrings.xml");
  return [...strings.matchAll(/<t[^>]*>([^<]*)/g)].map(([, text]) => text);
};

test("an emoji and a rare character typed into a cell are stored as they are", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  const texts = ["Hi 😀 da", "👨‍👩‍👧", "𠮷"];
  for (const text of texts) {
    await page.keyboard.type(text);
    // Für manche Zeichen lädt die Engine erst eine Schrift; so lange ginge das Enter verloren (#544).
    await expect(formulaBar(page)).toHaveValue(text);
    await page.keyboard.press("Enter");
  }
  expect(await storedTexts(page)).toEqual(texts);
});

test("Backspace removes the whole emoji, and so does undo", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.keyboard.type("a😀");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("b😀");
  await page.keyboard.press("Control+z");
  await page.keyboard.type("c");
  await page.keyboard.press("Enter");
  expect(await storedTexts(page)).toEqual(["abc"]);
});

test("undo brings back what typing replaced", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await goTo(page, "B2");
  await page.keyboard.press("F2");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.type("😀");
  await expect(formulaBar(page)).toHaveValue("ab😀");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(formulaBar(page)).toHaveValue("abc");
});
