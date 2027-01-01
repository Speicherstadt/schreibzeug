import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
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
 * Wie viel in ein mehrzeiliges Formularfeld ohne Scrollen passt (#628). Die erste Zeile passt immer, auch wenn ihre
 * Schrift höher ist als das Feld (packages/editor-core/src/pdf-field-text.ts); eine automatische Größe wird kleiner.
 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

type Sized = Field & { height: number; size: number };
const LOW: Sized = { name: "niedrig", at: [200, 757], height: 14, size: 12 };
const LARGE: Sized = { name: "gross", at: [200, 650], height: 100, size: 87 };
const AUTO: Sized = { name: "automatisch", at: [200, 550], height: 20, size: 0 };
/** Weiter unten läge der Punkt unter dem Rand des Fensters, und das Feld bliebe offen. */
const EMPTY = [500, 500] as const;

const openFields = async (page: Page, testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  for (const { name, at, height, size } of [LOW, LARGE, AUTO]) {
    const field = pdf.getForm().createTextField(name);
    field.enableMultiline();
    field.disableScrolling();
    field.addToPage(sheet, { x: 60, y: at[1] - height / 2, width: 300, height });
    // `setFontSize` kennt keine automatische Größe; sie ist eine 0 (ISO 32000-1, 12.7.3.3).
    field.acroField.setDefaultAppearance(`0 g /Helvetica ${size} Tf`);
  }
  const path = testInfo.outputPath("felder.pdf");
  await writeFile(path, await pdf.save({ updateFieldAppearances: false }));
  await openOwnFolder(page, testInfo);
  await upload(page, path, "felder.pdf");
  await openDocument(page, "felder.pdf", collectErrors(page));
};

const stored = async (page: Page, { name }: Field) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const field = pdf.getForm().getTextField(name);
  const look = field.acroField.getWidgets()[0]?.getDefaultAppearance();
  return { text: field.getText(), size: Number(look?.match(/([\d.]+) Tf/)?.[1]) };
};

const textOf = async (page: Page, { name }: Field) => (await fieldState(page, name)).text;

/** Die Größe, in der der Text im offenen Feld steht (word/Editor/Run.js `Get_CompiledPr`); nur für Tests. */
const shownSize = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    type Run = { Get_CompiledPr(copy: boolean): { FontSize: number } };
    type Form = { content: { GetElement(at: number): { GetElement(at: number): Run } } };
    const { Asc } = window as unknown as { Asc: { editor: { getPDFDoc(): { activeForm: Form } } } };
    const { content } = Asc.editor.getPDFDoc().activeForm;
    return content.GetElement(0).GetElement(0).Get_CompiledPr(false).FontSize;
  });
};

for (const field of [LOW, LARGE])
  test(`a line of ${field.size} pt fits into a field ${field.height} pt high, a second does not`, async ({
    page,
    browser,
  }, testInfo) => {
    await openFields(page, testInfo);
    const { page: ben } = await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await openField(page, field);
    await typeIntoField(page, field.name, "Hallo");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    expect(await textOf(page, field)).toBe("Hallo");
    await page.keyboard.press("Backspace");
    await expect.poll(() => textOf(page, field)).toBe("Hall");
    await page.keyboard.press("Control+z");
    await expect.poll(() => textOf(page, field)).toBe("Hallo");
    // Wie ein Buchstabe auf dem Handy, der noch nicht bestätigt ist.
    const input = await page.context().newCDPSession(page);
    await input.send("Input.imeSetComposition", { text: "é", selectionStart: 1, selectionEnd: 1 });
    await input.send("Input.insertText", { text: "é" });
    await expect.poll(() => textOf(page, field)).toBe("Halloé");
    await click(page, EMPTY);
    // Erst wer das Feld verlässt, gibt den Wert an die anderen weiter.
    for (const who of [page, ben]) await expect.poll(() => textIn(who, field)).toBe("Halloé");
    await save(page);
    expect(await stored(page, field)).toEqual({ text: "Halloé", size: field.size });
  });

test("text pasted into a field with a font higher than it stays", async ({ page }, testInfo) => {
  await openFields(page, testInfo);
  await copyElsewhere(page, "Hallo");
  await openField(page, LOW);
  await page.keyboard.press("Control+v");
  await expect.poll(() => textOf(page, LOW)).toBe("Hallo");
});

test("an automatic font gets smaller with more text and stays automatic in the file", async ({
  page,
}, testInfo) => {
  await openFields(page, testInfo);
  const long = "Lorem ipsum dolor sit amet ".repeat(8).trim();
  await copyElsewhere(page, long);
  await openField(page, AUTO);
  await typeIntoField(page, AUTO.name, "Hallo");
  const before = (await shownSize(page)) ?? 0;
  await page.keyboard.press("Control+v");
  await expect.poll(() => textOf(page, AUTO)).toBe(`Hallo${long}`);
  expect(await shownSize(page)).toBeLessThan(before);
  await click(page, EMPTY);
  await save(page);
  expect(await stored(page, AUTO)).toEqual({ text: `Hallo${long}`, size: 0 });
});

test("text that does not fit in the smallest automatic size either is refused and changes nothing", async ({
  page,
}, testInfo) => {
  await openFields(page, testInfo);
  await copyElsewhere(page, "Lorem ipsum dolor sit amet ".repeat(400));
  await openField(page, AUTO);
  await typeIntoField(page, AUTO.name, "Hallo");
  const before = await shownSize(page);
  await page.keyboard.press("Control+v");
  // Dass nichts ankommt, ist nirgends zu sehen; ausgemessen hat die Engine den Text danach.
  await page.waitForTimeout(3_000);
  await expect
    .poll(() => fieldState(page, AUTO.name))
    .toMatchObject({ text: "Hallo", waiting: false, clickable: true });
  expect(await shownSize(page)).toBe(before);
  await typeIntoField(page, AUTO.name, "!", "Hallo");
});

test("a composed word that needs a second line is refused, what is there stays", async ({
  page,
}, testInfo) => {
  await openFields(page, testInfo);
  await openField(page, LARGE);
  await typeIntoField(page, LARGE.name, "Hallo");
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "mmmmm", selectionStart: 5, selectionEnd: 5 });
  await expect.poll(() => textOf(page, LARGE)).toBe("Hallommmmm");
  await input.send("Input.insertText", { text: "mmmmm" });
  await expect.poll(() => textOf(page, LARGE)).toBe("Hallo");
});
