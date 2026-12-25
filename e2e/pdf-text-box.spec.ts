import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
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

test("a text box from another program keeps its lines when one only looks at it", async ({
  page,
}, testInfo) => {
  const pdf = await PDFDocument.create();
  const box = {
    Type: "Annot",
    Subtype: "FreeText",
    F: 4,
    Rect: [50, 700, 250, 760],
    DA: PDFString.of("0 g /Helv 12 Tf"),
    Contents: PDFHexString.fromText("Ort\r\nTag"),
  };
  const annots = pdf.context.obj([pdf.context.register(pdf.context.obj(box as never))]);
  pdf.addPage([595, 842]).node.set(PDFName.of("Annots"), annots);
  const path = testInfo.outputPath("fremd.pdf");
  await writeFile(path, await pdf.save());

  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fremd.pdf");
  await openDocument(page, "fremd.pdf", errors);
  const inside = await pagePoint(page, 60, 750);
  const beside = await pagePoint(page, 400, 750);
  const undo = page.getByRole("button", { name: "Rückgängig", exact: true }).first();
  // Das Feld gilt nach dem Verlassen immer als geändert; daran sieht man, dass der Doppelklick ankam.
  await expect(async () => {
    await page.mouse.dblclick(inside.x, inside.y);
    await page.waitForTimeout(500);
    await page.mouse.click(beside.x, beside.y);
    await expect(undo).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  await save(page);
  expect(await storedTexts(page)).toEqual(["Ort\r\nTag"]);
});
