import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { copyElsewhere } from "./clipboard";
import { click, type Field, fieldState, openField, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Was in einem Formularfeld ankommt: zu langer eingefügter Text (#630)
 * (packages/editor-core/src/pdf-field-text.ts).
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const TEN: Field = { name: "zehn", at: [270, 773] };
const FREE: Field = { name: "frei", at: [270, 723] };
const LINES: Field = { name: "zeilen", at: [270, 655] };
const EMPTY = [500, 460] as const;

const openFields = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const ten = pdf.getForm().createTextField(TEN.name);
  ten.setMaxLength(10);
  ten.addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  pdf.getForm().createTextField(FREE.name).addToPage(sheet, { x: 60, y: 710, width: 420, height: 26 });
  const lines = pdf.getForm().createTextField(LINES.name);
  lines.enableMultiline();
  lines.setMaxLength(10);
  lines.addToPage(sheet, { x: 60, y: 620, width: 420, height: 70 });
  const path = testInfo.outputPath("felder.pdf");
  await writeFile(path, await pdf.save());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "felder.pdf");
  await openDocument(page, "felder.pdf", collectErrors(page));
};

const stored = async (page: Page, { name }: Field) =>
  (await PDFDocument.load(await storedDocx(page, openFileId(page)))).getForm().getTextField(name).getText();

const paste = async (page: Page) => {
  await page.keyboard.press("Control+v");
  await page.waitForTimeout(500);
};
const LONG = "0123456789ABC";
const textOf = async (page: Page, { name }: Field) => (await fieldState(page, name)).text;

test("text too long for a field keeps its beginning when pasted, as when typed", async ({
  page,
}, testInfo) => {
  await openFields(page, testInfo);
  await copyElsewhere(page, LONG);
  await openField(page, TEN);
  await paste(page);
  expect(await textOf(page, TEN)).toBe("0123456789");
  // Das Feld ist voll: Es ändert sich nichts.
  await paste(page);
  expect(await textOf(page, TEN)).toBe("0123456789");
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, TEN)).toBe("");
  await typeIntoField(page, TEN.name, "vor");
  await paste(page);
  expect(await textOf(page, TEN)).toBe("vor0123456");
  // Am Anfang eingefügt, bleibt vom Einzufügenden der Anfang und vom Feld alles.
  await page.keyboard.press("Control+z");
  await expect.poll(() => textOf(page, TEN)).toBe("vor");
  await page.keyboard.press("Home");
  await paste(page);
  expect(await textOf(page, TEN)).toBe("0123456vor");
  // Was markiert ist, wird ersetzt und zählt nicht mit.
  await page.keyboard.press("Control+a");
  await paste(page);
  expect(await textOf(page, TEN)).toBe("0123456789");
  await click(page, EMPTY);
  await save(page);
  expect(await stored(page, TEN)).toBe("0123456789");
});

test("pasted text at the limit or below it arrives whole", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  for (const text of ["0123456789", "012345678"]) {
    await copyElsewhere(page, text);
    await openField(page, TEN);
    await page.keyboard.press("Control+a");
    await paste(page);
    expect(await textOf(page, TEN)).toBe(text);
  }
});

test("line breaks count towards the length of a field, as when the field is left", async ({
  page,
}, testInfo) => {
  await openFields(page, testInfo);
  await copyElsewhere(page, "01234\n56789AB\n\nC");
  await openField(page, LINES);
  await paste(page);
  const lines = async () => (await textIn(page, LINES))?.split(/\r\n|\r|\n/);
  expect(await lines()).toEqual(["01234", "5678"]);
  await click(page, EMPTY);
  await save(page);
  expect(await lines()).toEqual(["01234", "5678"]);
  expect((await stored(page, LINES))?.split(/\r\n|\r|\n/)).toEqual(["01234", "5678"]);
});
