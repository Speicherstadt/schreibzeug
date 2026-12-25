import { readFile, writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import {
  collectErrors,
  expectEditorReady,
  openAs,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { test } from "./test";

/**
 * „Rückgängig“ nimmt zu zweit nur das eigene angehängte PDF zurück
 * (packages/editor-core/src/pdf-undo-append.ts). Jede Seite ist an ihrer Höhe zu erkennen.
 */
const FIRST = 500;

const onePage = async (testInfo: TestInfo, height: number) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, height]);
  // Steht im Inhalt der Seite und ist auch in der gespeicherten Datei zu finden (storedContent).
  pdf
    .getPage(0)
    .node.set(PDFName.of("Contents"), pdf.context.register(pdf.context.stream(`% Seite${height}`)));
  const path = testInfo.outputPath(`${height}.pdf`);
  await writeFile(path, await pdf.save({ useObjectStreams: false }));
  return path;
};

const expectPages = (page: Page, count: number) =>
  expect(page.getByTestId("pdf-position")).toHaveText(new RegExp(`von ${count}$`), { timeout: 20_000 });

const stored = (page: Page) => storedDocx(page, openFileId(page));

/** Der Inhalt aller Seiten in der Datei, auch solcher, die es nicht mehr gibt. */
const storedContent = async (page: Page) => {
  const pdf = await PDFDocument.load(await stored(page));
  return pdf.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) => (object instanceof PDFRawStream ? [decodePDFRawStream(object).decode()] : []))
    .map((bytes) => Buffer.from(bytes).toString("latin1"))
    .join("\n");
};

const storedHeights = async (page: Page) =>
  (await PDFDocument.load(await stored(page))).getPages().map((sheet) => sheet.getHeight());

const openTogether = async (
  page: Page,
  browser: Parameters<typeof openAs>[0],
  testInfo: TestInfo,
  first?: string,
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, first ?? (await onePage(testInfo, FIRST)), `${FIRST}.pdf`);
  await openDocument(page, `${FIRST}.pdf`, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  const both = [page, ben.page];
  return {
    ben: ben.page,
    append: async (who: Page, height: number, count: number) => {
      await who.bringToFront();
      await who.getByTestId("append-pdf-input").setInputFiles(await onePage(testInfo, height));
      for (const each of both) await expectPages(each, count);
    },
    undo: async (who: Page, count: number) => {
      await who.bringToFront();
      await who.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
      for (const each of both) await expectPages(each, count);
    },
    saveAs: async (who: Page) => {
      await who.bringToFront();
      await save(who);
      return storedHeights(page);
    },
    /** Beide verlassen die Datei, damit niemand den alten Verlauf noch einmal abspielt. */
    reopen: async () => {
      const url = page.url();
      for (const who of both) await who.goto("about:blank");
      await page.goto(url);
      await expectEditorReady(page, errors);
    },
    expectNoErrors: () =>
      expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]),
  };
};

for (const saves of ["Anna", "Ben"])
  test(`Anna undoes her PDF after Ben appended one and ${saves} saves`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, append, undo, saveAs, reopen, expectNoErrors } = await openTogether(page, browser, testInfo);
    await append(page, 510, 2);
    await append(ben, 520, 3);
    await undo(page, 2);
    expect(await saveAs(saves === "Anna" ? page : ben)).toEqual([FIRST, 520]);

    // Die nächste Seite darf nicht an die Stelle von Bens Seite rücken.
    await append(page, 511, 3);
    expect(await saveAs(page)).toEqual([FIRST, 520, 511]);
    await reopen();
    await expectPages(page, 3);
    expectNoErrors();
  });

test("of three PDFs Anna undoes both of hers and Ben his", async ({ page, browser }, testInfo) => {
  const { ben, append, undo, saveAs, expectNoErrors } = await openTogether(page, browser, testInfo);
  await append(page, 510, 2);
  await append(ben, 520, 3);
  await append(page, 511, 4);
  await undo(page, 3);
  await undo(page, 2);
  expect(await saveAs(page)).toEqual([FIRST, 520]);
  await undo(ben, 1);
  expect(await saveAs(ben)).toEqual([FIRST]);
  expectNoErrors();
});

test("a PDF appended last leaves nothing in the file once undone", async ({ page, browser }, testInfo) => {
  const { ben, append, undo, saveAs } = await openTogether(page, browser, testInfo);
  await append(ben, 520, 2);
  await append(page, 510, 3);
  await undo(page, 2);
  expect(await saveAs(page)).toEqual([FIRST, 520]);
  const content = await storedContent(page);
  expect(content).toContain("Seite520");
  expect(content).not.toContain("Seite510");
});

test("Ben's PDF stays when the engine gives both the same name", async ({ page, browser }, testInfo) => {
  // So heißt ein Feld, das mit einem PDF angehängt und gespeichert wurde. Die Engine lässt den Namen dann aus und
  // vergibt den nächsten zweimal (pdf/src/document.js private_GetNextMergeName).
  const pdf = await PDFDocument.load(await readFile(await onePage(testInfo, FIRST)));
  pdf.getForm().createTextField("Name_Merged_0").addToPage(pdf.getPage(0), { x: 50, y: 50 });
  const first = testInfo.outputPath("feld.pdf");
  await writeFile(first, await pdf.save({ useObjectStreams: false }));
  const { ben, append, undo, saveAs } = await openTogether(page, browser, testInfo, first);
  await append(page, 510, 2);
  await append(ben, 520, 3);
  await undo(page, 2);
  expect(await saveAs(page)).toEqual([FIRST, 520]);
});
