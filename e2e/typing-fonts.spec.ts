import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { pagePoint } from "./pdf-page";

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

test("a PDF stays editable without a font that does not load", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/formular.pdf"), "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await page.route(FONTS, (route) => route.abort());
  const field = await pagePoint(page, 240, 716);
  await page.mouse.click(field.x, field.y);
  await page.keyboard.type("Anna 日本", { delay: 80 });
  await page.keyboard.press("Tab");
  await page.keyboard.type("Bremen", { delay: 80 });
  await page.mouse.click(field.x, field.y + 200);
  await save(page);
  const form = (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm();
  expect(form.getTextField("name").getText()).toBe("Anna 日本");
  expect(form.getTextField("ort").getText()).toBe("Bremen");
});
