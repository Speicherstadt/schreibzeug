import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from "pdf-lib";
import {
  collectErrors,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { pagePoint } from "./pdf-page";
import { test } from "./test";

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

/** Schreibt diese Zeilen in ein neues Textfeld und verlässt es. Langsam, weil dort Tasten verloren gehen können (#606). */
const writeTextBox = async (page: Page, lines = ["Ort"]) => {
  const tools = page.getByRole("toolbar", { name: "PDF-Werkzeuge" });
  await tools.getByRole("button", { name: "Textfeld", exact: true }).click();
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
    await page.keyboard.type(line, { delay: 250 });
  }
  await page.waitForTimeout(1_000);
  await page.keyboard.press("Escape");
};

/** Was in den Textfeldern der gespeicherten Datei als Text steht (/Contents, ISO 32000-1, 12.5.6.6). */
const storedTexts = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const annots = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).asArray();
  return annots
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => (dict.lookup(PDFName.of("Contents")) as PDFString | undefined)?.decodeText());
};

test("a text box keeps its text in the file when the other person saves", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await writeTextBox(page);
  await save(page);
  expect(await storedTexts(page)).toEqual(["Ort"]);
  await ben.page.bringToFront();
  await save(ben.page);
  expect(await storedTexts(page)).toEqual(["Ort"]);
});

test("a text box has the text it shows in the file after undo and redo", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await writeTextBox(page);
  // Erst der Klick daneben trägt den Text ein (pdf/src/annotations/freeText.js Blur); vorher nähme
  // „Rückgängig“ nur das Getippte zurück.
  const beside = await pagePoint(page, 560, 820);
  await page.mouse.click(beside.x, beside.y);
  await save(page);
  expect(await storedTexts(page)).toEqual(["Ort"]);

  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await save(page);
  expect(await storedTexts(page)).toEqual([""]);

  await page.getByRole("button", { name: "Wiederholen", exact: true }).first().click();
  await save(page);
  expect(await storedTexts(page)).toEqual(["Ort"]);
});

test("a text box keeps its lines in the file", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  await writeTextBox(page, ["Ort", "Tag"]);
  const beside = await pagePoint(page, 560, 820);
  await page.mouse.click(beside.x, beside.y);
  await save(page);
  // Getrennt mit CR, wie die Engine es im formatierten Text (/RC) schreibt.
  expect(await storedTexts(page)).toEqual(["Ort\rTag"]);
});
