import { writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { fieldState, openField } from "./pdf-page";

/** Tippen in ein mehrzeiliges Formularfeld (#551). */

const LINES = { name: "Zeilen", at: [200, 560] } as const;

const formWithLines = async (isScrolling = true): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const lines = pdf.getForm().createTextField(LINES.name);
  lines.enableMultiline();
  lines.addToPage(page, { x: 100, y: 500, width: 300, height: 100 });
  if (!isScrolling) {
    lines.disableScrolling();
    // Mit automatischer Größe nimmt die Engine in einem Feld, das nicht scrollt, gar keinen Text an.
    lines.setFontSize(12);
  }
  return pdf.save();
};

/** Eine langsame Leitung: Was die Engine jetzt noch an Schriften holt, kommt erst nach dem nächsten Buchstaben. */
const delayFonts = (page: Page) =>
  page.route(/\/fonts\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });

test("the first line break in a field loses no letter after it", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("zeilen.pdf");
  await writeFile(path, await formWithLines());
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "zeilen.pdf");
  await openDocument(page, "zeilen.pdf", errors);
  await expectEditorReady(page, errors);
  const fileId = openFileId(page);
  await openField(page, LINES);
  // Die erste Zeile hat kein Leerzeichen, der nächste Test schon.
  await delayFonts(page);
  await page.keyboard.type("Zeile");
  await page.keyboard.press("Enter");
  await page.keyboard.type("zwei");
  await expect.poll(async () => (await fieldState(page, LINES.name)).text).toMatch(/^Zeile[\r\n]+zwei$/);
  await save(page);
  const stored = await PDFDocument.load(await storedDocx(page, fileId));
  expect(stored.getForm().getTextField(LINES.name).getText()).toMatch(/^Zeile[\r\n]+zwei$/);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

// Ein solches Feld misst schon beim Tippen, ob der Text noch hineinpasst (pdf/src/forms/text.js EnterText).
test("the first space in a field that does not scroll loses no letter after it", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("fest.pdf");
  await writeFile(path, await formWithLines(false));
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fest.pdf");
  await openDocument(page, "fest.pdf", errors);
  await expectEditorReady(page, errors);
  await openField(page, LINES);
  await delayFonts(page);
  await page.keyboard.type("Zeile eins zwei");
  await expect.poll(async () => (await fieldState(page, LINES.name)).text).toBe("Zeile eins zwei");
});
