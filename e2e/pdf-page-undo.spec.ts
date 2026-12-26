import { writeFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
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
import { engineFrame } from "./engine-failure";
import { test } from "./test";

/**
 * Nimmt Anna zurück, dass es eine Seite gibt, die Ben inzwischen gelöscht oder verschoben hat, geht es für beide
 * weiter (packages/editor-core/src/pdf-page-locks.ts).
 */
const FIRST = 500;
const APPENDED = 510;

const onePage = async (testInfo: TestInfo, height: number) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, height]);
  const path = testInfo.outputPath(`${height}.pdf`);
  await writeFile(path, await pdf.save());
  return path;
};

/** Löschen und verschieben gehen sonst nur über die Miniaturen (pdf/src/thumbnails.js); nur für Tests. */
type Engine = {
  editor: {
    asc_RemovePage(pages: number[]): void;
    getPDFDoc(): {
      DoAction(action: () => void, description: number, self: null, pages: number[]): void;
      MovePages(pages: number[], to: number): void;
      Viewer: { file: { pages: { H: number; Dpi: number; originIndex?: number }[] } };
    };
  };
  AscDFH: { historydescription_Pdf_MovePage: number };
};

const removeSecond = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => (window as unknown as Engine).editor.asc_RemovePage([1]));

const moveSecondToFront = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { editor, AscDFH } = window as unknown as Engine;
    const doc = editor.getPDFDoc();
    doc.DoAction(() => doc.MovePages([1], 0), AscDFH.historydescription_Pdf_MovePage, null, [0, 1]);
  });

/** Die Seiten, wie die Engine sie zeigt: ihre Höhe, `leer` für eine neue leere. */
const shownPages = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as Engine).editor
      .getPDFDoc()
      .Viewer.file.pages.map(({ H, Dpi, originIndex }) =>
        originIndex === undefined ? "leer" : Math.round((H * 72) / Dpi),
      ),
  );

const undo = async (page: Page) => {
  await page.bringToFront();
  await page.getByRole("button", { name: "Rückgängig", exact: true }).first().click();
};

const addBlank = async (page: Page) => {
  await page.bringToFront();
  await page.getByRole("toolbar").getByRole("button", { name: "Leere Seite einfügen", exact: true }).click();
};

const append = async (page: Page, testInfo: TestInfo) => {
  await page.bringToFront();
  await page.getByTestId("append-pdf-input").setInputFiles(await onePage(testInfo, APPENDED));
};

const BLANK = "leer";

for (const { title, adds, change, undoes, pages } of [
  {
    title: "a blank page Ben removed",
    adds: BLANK,
    change: removeSecond,
    undoes: ["Anna", "Ben"],
    pages: [FIRST, BLANK],
  },
  {
    title: "a blank page Ben removed and brought back",
    adds: BLANK,
    change: removeSecond,
    undoes: ["Ben", "Anna"],
    pages: [FIRST, BLANK],
  },
  {
    title: "a blank page Ben moved",
    adds: BLANK,
    change: moveSecondToFront,
    undoes: ["Anna"],
    pages: [BLANK, FIRST],
  },
  {
    title: "an appended page Ben removed",
    adds: APPENDED,
    change: removeSecond,
    undoes: ["Anna", "Ben"],
    pages: [FIRST, APPENDED],
  },
])
  test(`Anna undoes ${title}`, async ({ page, browser }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, await onePage(testInfo, FIRST), `${FIRST}.pdf`);
    await openDocument(page, `${FIRST}.pdf`, errors);
    const ben = await openAs(browser, page.url(), testInfo);
    const both = [page, ben.page];
    const expectBoth = async (expected: (number | string)[]) => {
      for (const who of both) await expect.poll(() => shownPages(who)).toEqual(expected);
    };
    const saveBoth = async (expected: (number | string)[]) => {
      for (const who of both) {
        await who.bringToFront();
        await save(who);
        const pdf = await PDFDocument.load(await storedDocx(page, openFileId(page)));
        // Eine leere Seite ist so hoch wie die daneben.
        const heights = expected.map((shown) => (shown === BLANK ? FIRST : shown));
        expect(pdf.getPages().map((sheet) => sheet.getHeight())).toEqual(heights);
      }
    };

    await (adds === BLANK ? addBlank(page) : append(page, testInfo));
    await expectBoth([FIRST, adds]);
    await change(ben.page);
    await expectBoth(change === removeSecond ? [FIRST] : [adds, FIRST]);
    for (const name of undoes) {
      const who = name === "Anna" ? page : ben.page;
      await undo(who);
      // Es war der einzige Schritt; danach ist das Zurücknehmen auch dann fertig, wenn man nichts davon sieht.
      if (undoes.length > 1 || name === "Anna")
        await expect(who.getByRole("button", { name: "Rückgängig", exact: true }).first()).toBeDisabled();
    }
    await expectBoth(pages);
    await saveBoth(pages);

    // Und es geht weiter, hier und nach dem Neuöffnen.
    await (await engineFrame(ben.page)).evaluate(() =>
      (window as unknown as { editor: { asc_AddPage(at: number): void } }).editor.asc_AddPage(1),
    );
    const more = [pages[0] ?? FIRST, BLANK, ...pages.slice(1)];
    await expectBoth(more);
    for (const who of both) {
      await who.bringToFront();
      await save(who);
    }
    const url = page.url();
    for (const who of both) await who.goto("about:blank");
    await page.goto(url);
    await expectEditorReady(page, errors);
    await expect(page.getByTestId("pdf-position")).toHaveText(/von 3$/);
    expect([...errors, ...ben.errors].filter((line) => line.includes("[engine]"))).toEqual([]);
  });
