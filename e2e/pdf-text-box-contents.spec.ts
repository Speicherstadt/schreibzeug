import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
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
import { pdfTool } from "./clipboard";
import { test } from "./test";

/**
 * Der Text eines Textfelds in `Contents` (#612). Schreibzeug zeigt `RC` und `AP`; andere Programme lesen
 * `Contents`, etwa für eine Liste der Kommentare.
 */
const formular = join(import.meta.dirname, "../test-files/formular.pdf");

const openFormular = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", collectErrors(page));
};

const textOf = (dict: PDFDict, key: string) =>
  (dict.lookup(PDFName.of(key)) as PDFString | undefined)?.decodeText();

/** Je Textfeld der Text in `Contents` und der im formatierten Text; die Engine beendet darin jeden Absatz mit CR. */
const storedTexts = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf
    .getPage(0)
    .node.lookup(PDFName.of("Annots"), PDFArray)
    .asArray()
    .map((ref) => pdf.context.lookup(ref, PDFDict))
    .filter((dict) => dict.lookup(PDFName.of("Subtype")) === PDFName.of("FreeText"))
    .map((dict) => ({
      contents: textOf(dict, "Contents"),
      rich: textOf(dict, "RC")
        ?.replace(/<[^>]+>/g, "")
        .replaceAll("&#xD;", "\r")
        .replace(/\r$/, ""),
    }));
};

/** Öffnet ein Textfeld und schreibt hinein; langsam, denn zu zweit gehen schnelle Tasten verloren (#606). */
const writeTextBox = async (page: Page, lines: string[]) => {
  await pdfTool(page, "Textfeld").click();
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press("Enter");
    await page.keyboard.type(line, { delay: 250 });
  }
  await page.waitForTimeout(1_000);
  await page.keyboard.press("Escape");
};

test("a text box keeps its text in the file when the other person saves", async ({
  page,
  browser,
}, testInfo) => {
  await openFormular(page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await writeTextBox(page, ["Ort"]);
  await save(page);
  expect(await storedTexts(page)).toEqual([{ contents: "Ort", rich: "Ort" }]);
  await ben.page.bringToFront();
  await save(ben.page);
  expect(await storedTexts(page)).toEqual([{ contents: "Ort", rich: "Ort" }]);
});

test("two lines in a text box are two lines in the file", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await writeTextBox(page, ["Eins", "Zwei"]);
  await save(page);
  expect(await storedTexts(page)).toEqual([{ contents: "Eins\rZwei", rich: "Eins\rZwei" }]);
});

test("after undo and redo the file has the text that shows", async ({ page }, testInfo) => {
  await openFormular(page, testInfo);
  await writeTextBox(page, ["Ort"]);
  await save(page);
  await page.keyboard.press("Control+z");
  await save(page);
  const undone = await storedTexts(page);
  expect(undone).toHaveLength(1);
  for (const { contents, rich } of undone) expect(contents ?? "").toBe(rich ?? "");
  await page.keyboard.press("Control+y");
  await save(page);
  expect(await storedTexts(page)).toEqual([{ contents: "Ort", rich: "Ort" }]);
});
