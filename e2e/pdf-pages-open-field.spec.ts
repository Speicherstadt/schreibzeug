import { writeFile } from "node:fs/promises";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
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
import { pdfTool } from "./clipboard";
import { engineFrame } from "./engine-failure";
import { click, type Field, openField, textIn, typeIntoField } from "./pdf-page";
import { test } from "./test";

/**
 * Seiten löschen, einfügen, drehen und verschieben, während ein Formularfeld offen ist (#640,
 * packages/editor-core/src/pdf-history.ts, pdf-typed.ts): Bei allen und in der Datei steht danach dasselbe.
 */

/** Auf der ersten Seite; `zwei` steht auf der zweiten. */
const FIRST: Field = { name: "eins", at: [270, 773] };
const SECOND = "zwei";
const EMPTY = [500, 460] as const;

const twoPages = async () => {
  const pdf = await PDFDocument.create();
  for (const name of [FIRST.name, SECOND])
    pdf
      .getForm()
      .createTextField(name)
      .addToPage(pdf.addPage([595, 842]), { x: 60, y: 760, width: 420, height: 26 });
  return pdf.save();
};

const annex = async (testInfo: TestInfo) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]);
  const path = testInfo.outputPath("anlage.pdf");
  await writeFile(path, await pdf.save());
  return path;
};

const openAlone = async (page: Page, testInfo: TestInfo, pdf = twoPages()) => {
  const path = testInfo.outputPath("seiten.pdf");
  await writeFile(path, await pdf);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, "seiten.pdf");
  await openDocument(page, "seiten.pdf", errors);
  return errors;
};

/** Anna (`page`) und Ben haben das PDF mit zwei Seiten offen. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo, pdf = twoPages()) => {
  const errors = await openAlone(page, testInfo, pdf);
  const ben = await openAs(browser, page.url(), testInfo);
  return { ben: ben.page, errors: () => [...errors, ...ben.errors].filter((it) => it.includes("[engine]")) };
};

/** Die Seiten nach ihren Feldern und ihrer Drehung, wie die Engine sie zeigt; `leer` ohne Feld. */
const shownPages = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Pages = { fields: { GetFullName(): string }[]; GetRotate?(): number }[];
    type Viewer = { file: { pages: { Rotate: number }[] }; pagesInfo: { pages: Pages } };
    const { Viewer } = (
      window as unknown as { editor: { getPDFDoc(): { Viewer: Viewer } } }
    ).editor.getPDFDoc();
    return Viewer.file.pages.map(
      ({ Rotate }, index) => `${Viewer.pagesInfo.pages[index]?.fields[0]?.GetFullName() ?? "leer"} ${Rotate}`,
    );
  });

/** Dasselbe aus der gespeicherten Datei, dazu der Text im Feld „eins“, falls es das noch gibt. */
const storedPages = async (page: Page) => {
  const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
  const fields = pdf.getForm().getFields();
  const pages = pdf.getPages().map((sheet) => {
    const refs = sheet.node.Annots()?.asArray() ?? [];
    const field = fields.find((it) =>
      it.acroField.getWidgets().some(({ dict }) => refs.some((ref) => pdf.context.lookup(ref) === dict)),
    );
    return `${field?.getName() ?? "leer"} ${sheet.getRotation().angle}`;
  });
  const hasFirst = pages.some((it) => it.startsWith(FIRST.name));
  return { pages, text: hasFirst ? (pdf.getForm().getTextField(FIRST.name).getText() ?? "") : undefined };
};

const button = async (page: Page, name: string) => {
  await page.bringToFront();
  await page.getByRole("button", { name, exact: true }).first().click();
};

/** Beide zeigen das, und wer auch speichert, schreibt es in die Datei. */
const expectSame = async (people: Page[], pages: string[], text: string | undefined) => {
  for (const who of people) await expect.poll(() => shownPages(who), { timeout: 15_000 }).toEqual(pages);
  if (text !== undefined)
    for (const who of people) await expect.poll(async () => (await textIn(who, FIRST)) ?? "").toBe(text);
  for (const who of people) {
    await who.bringToFront();
    await save(who);
    expect(await storedPages(who)).toEqual({ pages, text });
  }
};

const ROTATED = ["eins 90", "zwei 0"];
const BOTH = ["eins 0", "zwei 0"];
const MOVED = ["zwei 0", "eins 0"];

/** Wie beim Ziehen in den Miniaturen (pdf/src/thumbnails.js reorderPagesMultiple). */
const moveFirst = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Thumbnails = { reorderPagesMultiple(pages: number[], to: number): void };
    type Doc = { Viewer: { thumbnails: Thumbnails } };
    (window as unknown as { editor: { getPDFDoc(): Doc } }).editor
      .getPDFDoc()
      .Viewer.thumbnails.reorderPagesMultiple([0], 1);
  });

const changes: {
  title: string;
  change: (ben: Page, testInfo: TestInfo) => Promise<unknown>;
  pages: string[];
}[] = [
  { title: "removes the page", change: (ben) => button(ben, "Seite löschen"), pages: ["zwei 0"] },
  {
    title: "removes the other page",
    change: async (ben) =>
      (await engineFrame(ben)).evaluate(() =>
        (window as unknown as { editor: { asc_RemovePage(pages: number[]): void } }).editor.asc_RemovePage([
          1,
        ]),
      ),
    pages: ["eins 0"],
  },
  {
    title: "adds a blank page",
    change: (ben) => button(ben, "Leere Seite einfügen"),
    pages: ["eins 0", "leer 0", "zwei 0"],
  },
  { title: "turns the page", change: (ben) => button(ben, "Seite nach rechts drehen"), pages: ROTATED },
  { title: "moves the page", change: moveFirst, pages: MOVED },
  {
    title: "appends a PDF",
    change: async (ben, testInfo) => ben.getByTestId("append-pdf-input").setInputFiles(await annex(testInfo)),
    pages: [...BOTH, "leer 0"],
  },
];

for (const { title, change, pages } of changes)
  test(`everyone and the file have the same after someone ${title} with a field open`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo);
    await ben.bringToFront();
    await openField(ben, FIRST);
    await typeIntoField(ben, FIRST.name, "Ben");
    await change(ben, testInfo);
    await expect.poll(() => shownPages(ben)).toEqual(pages);
    const isRemoved = !pages.some((it) => it.startsWith(FIRST.name));
    await expectSame([page, ben], pages, isRemoved ? undefined : "Ben");
    if (isRemoved) {
      // Zu zweit ist eins, was zusammen gesendet wurde: das Getippte und das Löschen.
      await button(ben, "Rückgängig");
      await expectSame([page, ben], BOTH, "");
    }
    expect(errors()).toEqual([]);
  });

/** Ein Wort, das die Eingabemethode noch nicht bestätigt hat, wie die Wortvorschläge am Handy. */
const compose = async (page: Page, text: string) => {
  const input = await page.context().newCDPSession(page);
  const at = { selectionStart: text.length, selectionEnd: text.length };
  await input.send("Input.imeSetComposition", { text, ...at });
  await expect.poll(() => textIn(page, FIRST)).toBe(text);
};

for (const { what, type } of [
  { what: "types", type: (page: Page, text: string) => typeIntoField(page, FIRST.name, text) },
  { what: "has an unconfirmed word", type: compose },
])
  test(`whoever ${what} on a page someone else removes finds the text again when the page comes back`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, errors } = await openTogether(page, browser, testInfo);
    await page.bringToFront();
    await openField(page, FIRST);
    await type(page, "Anna");
    await button(ben, "Seite löschen");
    await expectSame([page, ben], ["zwei 0"], undefined);
    await button(ben, "Rückgängig");
    await expectSame([page, ben], BOTH, "Anna");
    // Das Feld nimmt wieder etwas an, und auch das bekommen alle.
    await page.bringToFront();
    await openField(page, FIRST);
    await page.keyboard.press("End");
    await typeIntoField(page, FIRST.name, " Berger", "Anna");
    await click(page, EMPTY);
    await expectSame([page, ben], BOTH, "Anna Berger");
    expect(errors()).toEqual([]);
  });

test("whoever types on a page someone else moves keeps the text", async ({ page, browser }, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await page.bringToFront();
  await openField(page, FIRST);
  await typeIntoField(page, FIRST.name, "Anna");
  // Danach ist die Seite nicht mehr im Bild, und die Engine verlässt das Feld (pdf/src/viewer.js _paint).
  await moveFirst(ben);
  await expectSame([page, ben], MOVED, "Anna");
  expect(errors()).toEqual([]);
});

test("alone, undo brings back a removed page with the text of its open field", async ({ page }, testInfo) => {
  const errors = await openAlone(page, testInfo);
  await openField(page, FIRST);
  await typeIntoField(page, FIRST.name, "Anna");
  await button(page, "Seite nach rechts drehen");
  await button(page, "Seite löschen");
  await expectSame([page], ["zwei 0"], undefined);
  await button(page, "Rückgängig");
  await expectSame([page], ROTATED, "Anna");
  await button(page, "Rückgängig");
  await expect.poll(() => shownPages(page)).toEqual(BOTH);
  expect(errors.filter((it) => it.includes("[engine]"))).toEqual([]);
});

test("a page is gone for everyone although its text box is still open", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo);
  await ben.bringToFront();
  await pdfTool(ben, "Textfeld").click();
  // Langsam, denn zu zweit gehen dort schnelle Tasten verloren (#606).
  await ben.keyboard.type("Ort", { delay: 250 });
  await button(ben, "Seite löschen");
  await expectSame([page, ben], ["zwei 0"], undefined);
  await button(ben, "Rückgängig");
  await expectSame([page, ben], BOTH, "");
  expect(errors()).toEqual([]);
});

test("alone, undo right after turning a page turns it back and leaves the typed text", async ({
  page,
}, testInfo) => {
  const errors = await openAlone(page, testInfo);
  await openField(page, FIRST);
  await typeIntoField(page, FIRST.name, "Anna");
  await button(page, "Seite nach rechts drehen");
  await expect.poll(() => shownPages(page)).toEqual(ROTATED);
  await button(page, "Rückgängig");
  await expectSame([page], BOTH, "Anna");
  expect(errors.filter((it) => it.includes("[engine]"))).toEqual([]);
});

/** Drei Seiten, auf jeder dasselbe Feld „eins“. */
const sameFieldOnEveryPage = async () => {
  const pdf = await PDFDocument.create();
  const field = pdf.getForm().createTextField(FIRST.name);
  for (const page of [1, 2, 3].map(() => pdf.addPage([595, 842])))
    field.addToPage(page, { x: 60, y: 760, width: 420, height: 26 });
  return pdf.save();
};

/** Was das Feld auf jeder Seite zeigt. */
const textOnPages = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    type Pages = { fields: { GetValue(): string | undefined }[] }[];
    type Doc = { Viewer: { pagesInfo: { pages: Pages } } };
    return (window as unknown as { editor: { getPDFDoc(): Doc } }).editor
      .getPDFDoc()
      .Viewer.pagesInfo.pages.map(({ fields }) => fields[0]?.GetValue() ?? "");
  });

test("a field on several removed pages has the typed text on each when they come back", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, errors } = await openTogether(page, browser, testInfo, sameFieldOnEveryPage());
  await page.bringToFront();
  await openField(page, FIRST);
  await typeIntoField(page, FIRST.name, "Anna");
  await (await engineFrame(ben)).evaluate(() =>
    (window as unknown as { editor: { asc_RemovePage(pages: number[]): void } }).editor.asc_RemovePage([
      0, 1,
    ]),
  );
  for (const who of [page, ben]) await expect.poll(() => textOnPages(who)).toEqual(["Anna"]);
  await button(ben, "Rückgängig");
  for (const who of [page, ben]) await expect.poll(() => textOnPages(who)).toEqual(["Anna", "Anna", "Anna"]);
  expect(errors()).toEqual([]);
});
