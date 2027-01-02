import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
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
import { canUndo } from "./comments-together";
import { partXml } from "./docx";
import { engineFrame } from "./engine-failure";
import { formulaBar, goTo, nameBox } from "./sheet";
import { addSheet, tabs } from "./sheets-together";
import { test } from "./test";

/**
 * „Rückgängig“ zu zweit, während jemand auf einem anderen Blatt Zeilen und Spalten ändert: Beim Umrechnen auf
 * spätere Änderungen verglich die Engine die Blätter nicht (sdkjs cell/model/UndoRedo.js `CommuteRelated`).
 */

const SHEET = "Umsatz";
const OTHER = "Tabelle1";

const openSheet = async (page: Page, name: string) => {
  await page.bringToFront();
  await page.getByRole("tab", { name }).click();
};

const write = async (page: Page, cell: string, text: string) => {
  await goTo(page, cell);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await canUndo(page);
};

const change = async (page: Page, cell: string, entry: string) => {
  await goTo(page, cell);
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: entry, exact: true }).click();
  await canUndo(page);
};

const expectCells = async (page: Page, cells: Record<string, string>) => {
  await openSheet(page, SHEET);
  for (const [cell, text] of Object.entries(cells))
    await expect(async () => {
      await goTo(page, "A1");
      await goTo(page, cell);
      await expect(formulaBar(page)).toHaveValue(text, { timeout: 1_000 });
    }).toPass();
};

const undo = async (page: Page) => {
  await openSheet(page, SHEET);
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
};

/** Beide in umsatz.xlsx, mit einem zweiten, leeren Blatt; Anna steht auf dem ersten. */
const openTogether = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  await openOwnFolder(anna, testInfo);
  await upload(anna, join(import.meta.dirname, "../test-files/umsatz.xlsx"), "umsatz.xlsx");
  await openDocument(anna, "umsatz.xlsx", collectErrors(anna));
  const { page: ben } = await openAs(browser, anna.url(), testInfo);
  await canUndo(anna);
  await addSheet(anna);
  await expect(tabs(ben)).toHaveCount(2);
  await openSheet(anna, SHEET);
  return ben;
};

/** Die Texte dieser Zellen auf dem ersten Blatt, in der gespeicherten Datei. */
const storedTexts = async (page: Page, cells: string[]) => {
  const files = await storedDocx(page, openFileId(page));
  const strings = [...partXml(files, "xl/sharedStrings.xml").matchAll(/<t[^>]*>([^<]*)/g)];
  const sheet = partXml(files, "xl/worksheets/sheet1.xml");
  return cells.map((cell) => {
    const index = new RegExp(`<c r="${cell}"[^>]*><v>(\\d+)`).exec(sheet)?.[1];
    return strings[Number(index)]?.[1];
  });
};

test("undo hits its own cell after a row and a column were inserted on another sheet", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openTogether(anna, browser, testInfo);
  await write(anna, "A5", "NEU");
  await expectCells(ben, { A5: "NEU" });
  await openSheet(ben, OTHER);
  await change(ben, "A2", "Zeile einfügen");
  await change(ben, "A2", "Spalte einfügen");
  // Kommt nach Bens beiden Änderungen an: Dann hat Anna auch sie.
  await openSheet(ben, SHEET);
  await write(ben, "H1", "fertig");
  await expectCells(anna, { H1: "fertig" });

  await undo(anna);
  const expected = { A5: "Februar", A6: "März", B5: "Roth", B6: "Geißer" };
  await expectCells(ben, expected);
  // Wer weitertippt, überschreibt sonst die Zelle daneben.
  await expect(nameBox(anna)).toHaveValue("A5");
  await expectCells(anna, expected);
  await save(anna);
  expect(await storedTexts(anna, Object.keys(expected))).toEqual(Object.values(expected));
});

test("undo brings back a formula in its own cell, pointing to where the other sheet's row is now", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openTogether(anna, browser, testInfo);
  await write(anna, "J5", `=${OTHER}!A5`);
  await write(anna, "J5", "7");
  await expectCells(ben, { J5: "7" });
  await openSheet(ben, OTHER);
  await change(ben, "A2", "Zeile löschen");
  await openSheet(ben, SHEET);
  await write(ben, "H1", "fertig");
  await expectCells(anna, { H1: "fertig" });

  await undo(anna);
  for (const page of [ben, anna]) await expectCells(page, { J5: `=${OTHER}!A4`, J4: "" });
});

type Sheet = {
  Drawings: { from: { row: number; rowOff: number } }[];
  getRange2(cell: string): { getValue(): string };
};
type EngineWindow = { Asc: { editor: { wbModel: { getWorksheetByName(name: string): Sheet } } } };

/** Wo das Diagramm auf dem ersten Blatt beginnt, und was in H1 steht: Solange es ausgewählt ist, zeigt das keine Zelle. */
const readSheet = async (page: Page) =>
  (await engineFrame(page)).evaluate((name) => {
    const sheet = (window as unknown as EngineWindow).Asc.editor.wbModel.getWorksheetByName(name);
    const from = sheet.Drawings[0]?.from;
    return {
      chart: from && { row: from.row, offset: Math.round(from.rowOff) },
      h1: sheet.getRange2("H1").getValue(),
    };
  }, SHEET);
const chartPlace = async (page: Page) => (await readSheet(page)).chart;

test("undo puts a moved chart back where it was after a row was inserted on another sheet", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openTogether(anna, browser, testInfo);
  await goTo(anna, "A1:D7");
  await anna.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await anna.getByRole("menuitem", { name: "Diagramm: Säulen" }).click();
  await expect.poll(() => chartPlace(ben)).toBeDefined();
  await canUndo(anna);
  const before = await chartPlace(ben);
  await anna.keyboard.press("ArrowDown");
  await expect.poll(() => chartPlace(ben)).not.toEqual(before);
  await canUndo(anna);
  await openSheet(ben, OTHER);
  await change(ben, "A2", "Zeile einfügen");
  await openSheet(ben, SHEET);
  await write(ben, "H1", "fertig");
  await expect.poll(async () => (await readSheet(anna)).h1).toBe("fertig");

  await undo(anna);
  for (const page of [ben, anna]) await expect.poll(() => chartPlace(page)).toEqual(before);
});

test("undo still follows its cell when a row is inserted on the same sheet", async ({
  page: anna,
  browser,
}, testInfo) => {
  const ben = await openTogether(anna, browser, testInfo);
  await write(anna, "A5", "NEU");
  await expectCells(ben, { A5: "NEU" });
  await change(ben, "A2", "Zeile einfügen");
  await expectCells(anna, { A6: "NEU" });

  await undo(anna);
  for (const page of [ben, anna]) await expectCells(page, { A5: "Februar", A6: "Februar", A7: "März" });
});
