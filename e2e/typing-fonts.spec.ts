import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
} from "./app";
import { paragraphTexts } from "./docx";

/**
 * Das erste „ in einem Textdokument lässt die Engine Schriften nachladen (#534). Was man so lange tippt,
 * wartet (held-input.ts); scheitert das Laden, geht es ohne die Schrift weiter (engine-errors.ts).
 */

const FONTS = /\/fonts\//;
const TEXT = "Er sagt „Zitat“ und geht";

const openNew = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  await page
    .locator("iframe")
    .first()
    .click({ position: { x: 640, y: 210 } });
};

const storedTexts = async (page: Page) => {
  await save(page);
  return paragraphTexts(await storedXml(page, openFileId(page)));
};

test("typing goes on while the engine loads a font", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.route(FONTS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.keyboard.type(TEXT, { delay: 80 });
  expect(await storedTexts(page)).toEqual([TEXT]);
});

test("typing goes on without a font that does not load", async ({ page }, testInfo) => {
  await openNew(page, testInfo);
  await page.route(FONTS, (route) => route.abort());
  await page.keyboard.type(TEXT, { delay: 80 });
  expect(await storedTexts(page)).toEqual([TEXT]);
});
