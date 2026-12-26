import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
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
import { copyElsewhere } from "./clipboard";
import { click, type Field, fieldState, openField, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Was in einem Formularfeld ankommt: zu langer eingefügter Text (#630) und Zeichen jenseits von U+FFFF (#515)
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

const withBen = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return ben.page;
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
  for (const text of ["0123456789", "012345678", "👍345678901"]) {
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

for (const field of [FREE, TEN])
  test(`an emoji in the field “${field.name}” stays when someone types on`, async ({
    page,
    browser,
  }, testInfo) => {
    await openFields(page, testInfo);
    const ben = await withBen(page, browser, testInfo);
    await copyElsewhere(page, "Hi 😀");
    await openField(page, field);
    await paste(page);
    await click(page, EMPTY);
    for (const who of [page, ben]) await expect.poll(() => textIn(who, field)).toBe("Hi 😀");
    await openField(page, field);
    await page.keyboard.press("End");
    await page.keyboard.type("x𠮷");
    await expect.poll(() => textOf(page, field)).toBe("Hi 😀x𠮷");
    await click(page, EMPTY);
    for (const who of [page, ben]) await expect.poll(() => textIn(who, field)).toBe("Hi 😀x𠮷");
    // Auch wenn die andere Person weiterschreibt.
    await openField(ben, field);
    await ben.keyboard.press("End");
    await ben.keyboard.type("y");
    await click(ben, EMPTY);
    for (const who of [page, ben]) await expect.poll(() => textIn(who, field)).toBe("Hi 😀x𠮷y");
    await save(page);
    expect(await stored(page, field)).toBe("Hi 😀x𠮷y");
    await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    for (const who of [page, ben]) await expect.poll(() => textIn(who, field)).toBe("Hi 😀");
  });

/** Text- und Kombifelder ohne und mit einem Skript, das jede Eingabe prüft (ISO 32000-1, Tabelle 196, K). */
const checkedForm = async () => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const place = (y: number) => ({ x: 60, y, width: 420, height: 26 });
  const form = pdf.getForm();
  form.createTextField("frei").addToPage(sheet, place(760));
  const checked = form.createTextField("geprüft");
  checked.addToPage(sheet, place(710));
  const [, checkedCity] = ["stadt", "geprüfte stadt"].map((name, index) => {
    const field = form.createDropdown(name);
    field.setOptions(["Kiel", "Bonn"]);
    field.enableEditing();
    field.addToPage(sheet, place(660 - 50 * index));
    return field;
  });
  for (const field of [checked, checkedCity])
    for (const { dict } of field?.acroField.getWidgets() ?? [])
      dict.set(
        PDFName.of("AA"),
        pdf.context.obj({ K: { S: "JavaScript", JS: PDFString.of("event.rc = true;") } }),
      );
  return pdf.save();
};

for (const [kind, name, y] of [
  ["text field", "frei", 773],
  ["text field with a script", "geprüft", 723],
  ["combo box", "stadt", 673],
  ["combo box with a script", "geprüfte stadt", 623],
] as const)
  test(`behind an emoji one can write, compose and delete in a ${kind}`, async ({ page }, testInfo) => {
    const field: Field = { name, at: [200, y] };
    const path = testInfo.outputPath("felder.pdf");
    await writeFile(path, await checkedForm());
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, path, "felder.pdf");
    await openDocument(page, "felder.pdf", errors);
    await copyElsewhere(page, "a😀b");
    await openField(page, field);
    await paste(page);
    expect(await textOf(page, field)).toBe("a😀b");
    await page.keyboard.press("Backspace");
    await expect.poll(() => textOf(page, field)).toBe("a😀");
    await page.keyboard.type("xy");
    await expect.poll(() => textOf(page, field)).toBe("a😀xy");
    // Wie ein Akzent oder ein Wort auf dem Handy, das noch nicht bestätigt ist.
    const input = await page.context().newCDPSession(page);
    await input.send("Input.imeSetComposition", { text: "é", selectionStart: 1, selectionEnd: 1 });
    await input.send("Input.insertText", { text: "é" });
    await expect.poll(() => textOf(page, field)).toBe("a😀xyé");
    for (const left of ["a😀xy", "a😀x", "a😀", "a"]) {
      await page.keyboard.press("Backspace");
      await expect.poll(() => textOf(page, field)).toBe(left);
    }
    await page.keyboard.press("Control+z");
    await click(page, EMPTY);
    expect(errors.filter((it) => it.includes("[engine]"))).toEqual([]);
  });
