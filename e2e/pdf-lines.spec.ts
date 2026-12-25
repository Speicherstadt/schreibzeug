import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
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

const formWithLines = async (): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const lines = pdf.getForm().createTextField(LINES.name);
  lines.enableMultiline();
  lines.addToPage(page, { x: 100, y: 500, width: 300, height: 100 });
  return pdf.save();
};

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
  // Eine langsame Leitung: Was die Engine jetzt noch an Schriften holt, kommt erst nach dem nächsten Buchstaben.
  // Die erste Zeile hat kein Leerzeichen, denn auch das holt noch Schriften (#556).
  await page.route(/\/fonts\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await page.keyboard.type("Zeile");
  await page.keyboard.press("Enter");
  await page.keyboard.type("zwei");
  await expect.poll(async () => (await fieldState(page, LINES.name)).text).toMatch(/^Zeile[\r\n]+zwei$/);
  await save(page);
  const stored = await PDFDocument.load(await storedDocx(page, fileId));
  expect(stored.getForm().getTextField(LINES.name).getText()).toMatch(/^Zeile[\r\n]+zwei$/);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});
