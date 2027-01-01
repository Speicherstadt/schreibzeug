import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { click, type Field, fieldState, openField, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Zwei Personen schreiben ins selbe Formularfeld (#514, packages/editor-core/src/pdf-typed.ts). Wer noch
 * tippt, behält seinen Text; vorher war er danach beschädigt, oder der Editor fiel aus.
 */

const TEXT: Field = { name: "name", at: [270, 773] };
const COMBO: Field = { name: "farbe", at: [160, 723] };
const LINES: Field = { name: "text", at: [270, 655] };
/** Ein Listenfeld: Es zeigt alle Optionen und hat keinen Text, in den man tippt. */
const LIST: Field = { name: "note", at: [100, 520] };
const EMPTY = [500, 560] as const;

/** Das Formular; mit `value` steht das schon in jedem Feld, mit `isLong` folgt eine leere Seite. */
const form = async (value = "", isLong = false) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const fields = pdf.getForm();
  const name = fields.createTextField(TEXT.name);
  name.setText(value);
  name.addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  const combo = fields.createDropdown(COMBO.name);
  combo.addOptions(["Rot", "Blau"]);
  combo.enableEditing();
  // „Auswahl sofort übernehmen“: Wer eine Option wählt, verlässt damit das Feld.
  combo.enableSelectOnClick();
  if (value) combo.select(value);
  combo.addToPage(sheet, { x: 60, y: 710, width: 420, height: 26 });
  const lines = fields.createTextField(LINES.name);
  lines.enableMultiline();
  lines.setText(value);
  lines.addToPage(sheet, { x: 60, y: 620, width: 420, height: 70 });
  const list = fields.createOptionList(LIST.name);
  list.addOptions(["1", "2", "3", "4"]);
  list.addToPage(sheet, { x: 60, y: 480, width: 100, height: 80 });
  list.setFontSize(12);
  if (isLong) pdf.addPage([595, 842]);
  return pdf.save();
};

const openTogether = async (
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  value?: string,
  isLong?: boolean,
) => {
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await form(value, isLong));
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "formular.pdf");
  await page.getByRole("link", { name: "formular.pdf", exact: true }).click();
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  return { ben: ben.page, errors: () => [...errors, ...ben.errors].filter((it) => it.includes("[engine]")) };
};

const expectText = async (who: Page, field: Field, text: string) =>
  expect.poll(() => textIn(who, field)).toBe(text);

const storedText = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  return pdf.getForm().getTextField(TEXT.name).getText();
};

/** Ben ersetzt, was im Feld steht, und verlässt es. */
const fillIn = async (ben: Page, field: Field, text: string) => {
  await openField(ben, field);
  await ben.keyboard.press("ControlOrMeta+a");
  await typeIntoField(ben, field.name, text);
  await click(ben, EMPTY);
};

const KINDS = [
  { kind: "a text field", field: TEXT },
  { kind: "a combo box", field: COMBO },
  { kind: "a field with several lines", field: LINES },
] as const;

for (const { kind, field } of KINDS)
  test(`whoever is typing into ${kind} keeps the text when someone else fills it in`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo);
    await openField(page, field);
    const [begun, text] = ["Anna Berger aus Kiel", "Anna Berger aus Kiel an der Förde"];
    await typeIntoField(page, field.name, begun);
    // Ein kürzerer Wert kommt an: Beim Zeichnen vor der nächsten Taste fiel der Editor aus.
    await fillIn(ben, field, "Be");
    await save(ben);
    await page.waitForTimeout(1_000);
    await typeIntoField(page, field.name, text.slice(begun.length), begun);
    await click(page, EMPTY);
    for (const who of [page, ben]) await expectText(who, field, text);
    expect(errors()).toEqual([]);
  });

for (const { kind, field } of KINDS)
  test(`a shorter value arriving in ${kind} nobody has typed into leaves it writable`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo, "Anna Berger aus Kiel an der Förde");
    await openField(page, field);
    await page.keyboard.press("End");
    await fillIn(ben, field, "B");
    await expectText(page, field, "B");
    // Der Cursor stand hinter dem Ende des neuen Texts, und der Editor fiel beim nächsten Zeichnen aus.
    await page.waitForTimeout(1_000);
    await typeIntoField(page, field.name, "en", "B");
    await click(page, EMPTY);
    for (const who of [page, ben]) await expectText(who, field, "Ben");
    expect(errors()).toEqual([]);
  });

test("a shorter value arriving after undo has taken back the typing shows up", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, "Anna Berger aus Kiel an der Förde");
  await openField(page, TEXT);
  await page.keyboard.press("End");
  await typeIntoField(page, TEXT.name, "x", "Anna Berger aus Kiel an der Förde");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
  await expectText(page, TEXT, "Anna Berger aus Kiel an der Förde");
  await fillIn(ben, TEXT, "B");
  await expectText(page, TEXT, "B");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT, "B");
  expect(errors()).toEqual([]);
});

test("undo and Escape lead to what the other person wrote, and the file has it too", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await openField(page, TEXT);
  await typeIntoField(page, TEXT.name, "An");
  await fillIn(ben, TEXT, "Ben");
  // Bens Wert ist da, sobald auch seine eigene Kopie nichts mehr zu senden hat.
  await save(ben);
  await expectText(page, TEXT, "An");
  const undo = page.getByRole("button", { name: "Rückgängig", exact: true }).first();
  await undo.click();
  await expectText(page, TEXT, "A");
  await undo.click();
  await expectText(page, TEXT, "Ben");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT, "Ben");

  // Dasselbe mit Escape: Es verwirft nur, was Anna getippt hat.
  await openField(page, TEXT);
  await page.keyboard.press("End");
  await typeIntoField(page, TEXT.name, " Anna", "Ben");
  await fillIn(ben, TEXT, "Berta");
  await save(ben);
  await expectText(ben, TEXT, "Berta");
  await expectText(page, TEXT, "Ben Anna");
  await page.keyboard.press("Escape");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT, "Berta");
  await save(page);
  expect(await storedText(page)).toBe("Berta");
  expect(errors()).toEqual([]);
});

for (const { kind, field, value } of [
  { kind: "a text field", field: TEXT, value: "Ben" },
  { kind: "a combo box", field: COMBO, value: "Blau" },
])
  test(`undo after leaving ${kind} shows everyone what the other person wrote`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo);
    await openField(page, field);
    await typeIntoField(page, field.name, "Anna");
    await fillIn(ben, field, value);
    await save(ben);
    await page.waitForTimeout(1_000);
    await click(page, EMPTY);
    for (const who of [page, ben]) await expectText(who, field, "Anna");
    // Der Wert war danach wieder der fremde, der gezeigte Text aber der von davor, hier also leer.
    await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    for (const who of [page, ben]) await expectText(who, field, value);
    expect(errors()).toEqual([]);
  });

test("an option someone else chooses waits until the typing is undone or taken over", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, "Rot");
  await openField(page, COMBO);
  await page.keyboard.press("End");
  await typeIntoField(page, COMBO.name, "wein", "Rot");
  // „Blau“ steht in der Liste: Die Engine wählt die Option, statt nur den Text zu setzen.
  await fillIn(ben, COMBO, "Blau");
  await save(ben);
  await expectText(page, COMBO, "Rotwein");
  // Im Kombifeld nimmt die Engine das Getippte auf einmal zurück.
  await page.keyboard.press("ControlOrMeta+z");
  await expectText(page, COMBO, "Blau");
  await page.keyboard.press("Tab");
  for (const who of [page, ben]) await expectText(who, COMBO, "Blau");

  await openField(page, COMBO);
  await page.keyboard.press("End");
  await typeIntoField(page, COMBO.name, "grün", "Blau");
  await fillIn(ben, COMBO, "Rot");
  await save(ben);
  await page.keyboard.press("Tab");
  for (const who of [page, ben]) await expectText(who, COMBO, "Blaugrün");
  expect(errors()).toEqual([]);
});

test("an option someone else chooses does not close the field being typed into", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, "Rot");
  await openField(page, TEXT);
  await page.keyboard.press("End");
  await typeIntoField(page, TEXT.name, "wein", "Rot");
  await fillIn(ben, COMBO, "Blau");
  await save(ben);
  await expectText(page, COMBO, "Blau");
  await typeIntoField(page, TEXT.name, " trocken", "Rotwein");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT, "Rotwein trocken");
  expect(errors()).toEqual([]);
});

/** Wie jede Seite gedreht ist (pdf/src/viewer.js file.pages); so viele Einträge wie Seiten. */
const pagesOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    type Viewer = { file: { pages: Array<{ Rotate: number }> } };
    const { editor } = (window as unknown as { Asc: { editor: { getPDFDoc(): { Viewer: Viewer } } } }).Asc;
    return editor.getPDFDoc().Viewer.file.pages.map(({ Rotate }) => Rotate);
  });
};

for (const { key, name } of [
  { key: "Enter", name: "Anna" },
  { key: "Escape", name: "Ben" },
])
  test(`changes to pages reach everyone after ${key} has left the field someone else filled in`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo);
    await openField(page, TEXT);
    await typeIntoField(page, TEXT.name, "Anna");
    await fillIn(ben, TEXT, "Ben");
    await save(ben);
    await page.keyboard.press(key);
    for (const who of [page, ben]) await expectText(who, TEXT, name);
    // Beim nächsten Einspielen schrieb die Engine wieder in den Verlauf des Felds, den niemand bekommt.
    if (key === "Escape") await fillIn(ben, COMBO, "Blau");
    await save(ben);
    await page.waitForTimeout(1_000);
    await page.getByRole("button", { name: "Leere Seite einfügen" }).click();
    for (const who of [page, ben]) await expect.poll(async () => (await pagesOf(who))?.length).toBe(2);
    await page.getByRole("button", { name: "Seite nach rechts drehen" }).click();
    await expect.poll(() => pagesOf(page)).toContain(90);
    await expect.poll(() => pagesOf(ben)).toEqual(await pagesOf(page));
    expect(errors()).toEqual([]);
  });

/** Entfernt eine Seite; sie muss dafür nicht im Bild sein (pdf/api.js). */
const removePage = async (page: Page, index: number) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  await frame?.evaluate((at) => {
    const { Asc } = window as unknown as { Asc: { editor: { asc_RemovePage(pages: number[]): void } } };
    Asc.editor.asc_RemovePage([at]);
  }, index);
};

for (const { which, index, end } of [
  // Das Feld ist weg: Kommt es zurück, gilt für alle, was darin getippt war (#640).
  { which: "its page", index: 0, end: "Anna" },
  { which: "another page", index: 1, end: "Anna Berger" },
])
  test(`everyone has the same after ${which} was removed while someone types, and brought back`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo, "", true);
    await openField(page, TEXT);
    await typeIntoField(page, TEXT.name, "Anna");
    await fillIn(ben, TEXT, "Ben");
    await save(ben);
    await removePage(ben, index);
    await expect.poll(async () => (await pagesOf(page))?.length).toBe(1);
    if (index === 1) await typeIntoField(page, TEXT.name, " Berger", "Anna");
    await ben.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
    await expect.poll(async () => (await pagesOf(page))?.length).toBe(2);
    await click(page, EMPTY);
    for (const who of [page, ben]) await expectText(who, TEXT, end);
    await save(page);
    expect(await storedText(page)).toBe(end);
    expect(errors()).toEqual([]);
  });

test("whoever is typing keeps the text when someone else appends a PDF", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await openField(page, TEXT);
  await typeIntoField(page, TEXT.name, "Anna");
  // Beim Anhängen setzt die Engine alle leeren Felder noch einmal auf ihren Wert, auch für die anderen
  // (pdf/src/document.js private_AfterFillFormsParents): Der Text war weg, und der Editor fiel aus.
  const path = testInfo.outputPath("anlage.pdf");
  const annex = await PDFDocument.create();
  annex.addPage([400, 500]);
  await writeFile(path, await annex.save());
  await ben.getByTestId("append-pdf-input").setInputFiles(path);
  await expect.poll(async () => (await pagesOf(page))?.length).toBe(2);
  await page.waitForTimeout(1_000);
  await typeIntoField(page, TEXT.name, " Berger", "Anna");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT, "Anna Berger");
  await save(page);
  expect(await storedText(page)).toBe("Anna Berger");
  expect(errors()).toEqual([]);
});

test("a list that is open shows what someone else chooses, and the arrow keys go on from there", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await openField(page, LINES);
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await fieldState(page, LIST.name)).open).toBe(true);
  // Der oberste Eintrag, „1“.
  await click(ben, [100, 553]);
  await expectText(ben, LIST, "1");
  await click(ben, EMPTY);
  await save(ben);
  await expectText(page, LIST, "1");
  await page.keyboard.press("ArrowDown");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, LIST, "2");
  expect(errors()).toEqual([]);
});

test("what was selected or where the cursor was still counts when someone else's value arrives", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, "Rot");
  // Alles markiert: Die nächste Taste ersetzt auch den fremden Wert.
  await openField(page, TEXT);
  await page.keyboard.press("ControlOrMeta+a");
  await fillIn(ben, TEXT, "Benjamin");
  await save(ben);
  await expectText(page, TEXT, "Benjamin");
  await typeIntoField(page, TEXT.name, "Anna");
  await click(page, EMPTY);
  for (const who of [page, ben]) await expectText(who, TEXT, "Anna");

  // Kommt derselbe Wert noch einmal, bleibt der Cursor, wo er war.
  await openField(page, TEXT);
  await page.keyboard.press("Home");
  await fillIn(ben, TEXT, "Anna");
  await save(ben);
  await page.keyboard.type("x");
  await expectText(page, TEXT, "xAnna");
  expect(errors()).toEqual([]);
});
