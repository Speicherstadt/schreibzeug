import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createDocument,
  createFile,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
} from "./app";
import { paragraphTexts } from "./docx";
import { test } from "./test";

type Cell = {
  GetText(options: object): string;
  MoveCursorToEndPos(isAdding: boolean): void;
  SetThisElementCurrent(isUpdating: boolean): void;
};
/** `GetVMerge` 2: Eine senkrecht verbundene Zelle darüber verdeckt diese (word/Editor/Table.js). */
type TableCell = { Content: Cell; GetVMerge(): number };
type Table = {
  TableGrid: unknown[];
  /** Die Spalten, wie sie gezeichnet werden (word/Editor/Table.js private_RecalculateGrid). */
  TableGridCalc: unknown[];
  Content: { Content: TableCell[] }[];
};
type EngineWindow = {
  AscCommon: { History: { Index: number } };
  editor: {
    WordControl: {
      m_oLogicDocument: {
        Content?: Partial<Table>[];
        Slides?: { cSld: { spTree: { graphicObject?: Table }[] } }[];
      };
    };
    /** word/api.js, slide/api.js */
    put_Table(columns: number, rows: number): void;
    addColumnRight(count: number): void;
    addRowAbove(count: number): void;
    selectColumn(): void;
    MergeCells(): void;
  };
};

const engineOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Was beim Relay ist, steht nicht mehr im eigenen Verlauf (word/Editor/Document.js Document_Undo). */
const sent = async (page: Page) => {
  const engine = await engineOf(page);
  await expect
    .poll(() => engine.evaluate(() => (window as unknown as EngineWindow).AscCommon.History.Index))
    .toBe(-1);
};

/** Die Spalten der Tabelle, wie sie die Kopie dieser Seite zeigt. */
const columns = async (page: Page) =>
  (await engineOf(page)).evaluate(
    () =>
      (window as unknown as EngineWindow).editor.WordControl.m_oLogicDocument.Content?.find(
        ({ TableGrid }) => TableGrid,
      )?.TableGrid?.length,
  );

for (const [way, undo] of [
  ["the button", (page: Page) => page.getByRole("button", { name: "Rückgängig", exact: true }).click()],
  ["Ctrl+Z", (page: Page) => page.keyboard.press("ControlOrMeta+z")],
] as const) {
  test(`undoing a new column together with ${way} takes back nothing else (#579)`, async ({
    page,
    browser,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createDocument(page, "Tabelle");
    await expectEditorReady(page, errors);
    const ben = await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    const table = page.getByRole("toolbar").getByRole("button", { name: "Tabelle", exact: true });
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await table.click();
    await page.getByRole("button", { name: "Tabelle 2 × 2", exact: true }).click();
    await page.keyboard.type("wichtig");
    await sent(page);
    // In der letzten Spalte: Die neue ist die dritte, die Tabelle hat aber nur zwei Zeilen.
    await page.keyboard.press("Tab");
    await table.click();
    await page.getByRole("menuitem", { name: "Spalte rechts einfügen" }).click();
    await sent(page);
    await expect.poll(() => columns(ben.page)).toBe(3);
    await undo(page);
    for (const who of [page, ben.page]) await expect.poll(() => columns(who)).toBe(2);

    // Erst das nächste Speichern nahm noch etwas zurück.
    await page.keyboard.type("danach");
    await sent(page);
    await page.waitForTimeout(2_000);
    await save(page);
    const xml = await storedXml(page, openFileId(page));
    expect(paragraphTexts(xml).join(" ")).toContain("wichtig");
    expect(paragraphTexts(xml).join(" ")).toContain("danach");
    expect(xml.match(/<w:gridCol /g)).toHaveLength(2);
    expect(errors).toEqual([]);
  });
}

/** Die Tabelle des Dokuments oder der ersten Folie: ihre Spalten und der Text aller Zellen. */
const tableOf = async (page: Page) =>
  (await engineOf(page)).evaluate(() => {
    const { Content, Slides } = (window as unknown as EngineWindow).editor.WordControl.m_oLogicDocument;
    const table =
      Content?.find(({ TableGrid }) => TableGrid) ??
      Slides?.[0]?.cSld.spTree.map(({ graphicObject }) => graphicObject).find(Boolean);
    // Klein: Die Autokorrektur schreibt den ersten Buchstaben einer Zelle irgendwann groß.
    const textOf = (cell: TableCell) => cell.Content.GetText({}).trim().toLowerCase();
    const cells = table?.Content?.flatMap((row) => row.Content) ?? [];
    const covered = cells.filter((cell) => cell.GetVMerge() === 2);
    return {
      columns: table?.TableGrid?.length,
      drawn: table?.TableGridCalc?.length,
      cells: cells.map(textOf),
      text: cells.map(textOf).join(""),
      hidden: covered.map(textOf).join(""),
    };
  });

test("undoing a new column together takes back nothing else on a slide either (#579)", async ({
  page,
  browser,
}, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Tabelle");
  await expectEditorReady(page, errors);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  const engine = await engineOf(page);
  await engine.evaluate(() => (window as unknown as EngineWindow).editor.put_Table(2, 2));
  await expect.poll(() => tableOf(ben.page)).toMatchObject({ columns: 2 });
  await page.keyboard.type("wichtig", { delay: 30 });
  await expect.poll(() => tableOf(ben.page)).toMatchObject({ columns: 2, text: "wichtig" });
  await sent(page);
  await page.keyboard.press("Tab");
  await engine.evaluate(() => (window as unknown as EngineWindow).editor.addColumnRight(1));
  await expect.poll(() => tableOf(ben.page)).toMatchObject({ columns: 3 });
  await sent(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  for (const who of [page, ben.page]) await expect.poll(() => tableOf(who)).toMatchObject({ columns: 2 });
  // Das nächste Speichern nahm noch etwas zurück; es folgt auf die nächste Eingabe.
  await page.keyboard.type("danach", { delay: 30 });
  await expect.poll(async () => (await tableOf(ben.page)).text).toContain("danach");
  await sent(page);
  for (const who of [page, ben.page]) expect((await tableOf(who)).text).toContain("wichtig");
  expect(errors).toEqual([]);
});

/** Zwei Personen mit einer Tabelle 2 × 2, die Anna Zelle für Zelle füllt. */
const withTable = async (
  { page, browser }: { page: Page; browser: Browser },
  testInfo: TestInfo,
  kind: "Dokument" | "Präsentation",
  cells: string[],
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Tabelle");
  await expectEditorReady(page, errors);
  const ben = (await openAs(browser, page.url(), testInfo)).page;
  await page.bringToFront();
  if (kind === "Dokument") await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  const engine = await engineOf(page);
  await engine.evaluate(() => (window as unknown as EngineWindow).editor.put_Table(2, 2));
  await expect.poll(() => tableOf(ben)).toMatchObject({ columns: 2 });
  for (const [index, text] of cells.entries()) {
    if (index > 0) await page.keyboard.press("Tab");
    await page.keyboard.type(text, { delay: 30 });
  }
  await expect.poll(async () => (await tableOf(ben)).cells).toEqual(cells);
  await sent(page);
  return { ben, engine, errors };
};

const FILLED = ["eins", "zwei", "drei", "vier"];

for (const kind of ["Dokument", "Präsentation"] as const)
  test(`text typed after undoing a new row replaces no cell (${kind}, #579)`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, engine } = await withTable({ page, browser }, testInfo, kind, FILLED);
    // Die Zellen der ersten Zeile auswählen: „Zeile oberhalb“ lässt sie in sich ausgewählt.
    for (let index = 0; index < 3; index++) await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Home");
    for (let index = 0; index < 5; index++) await page.keyboard.press("Shift+ArrowRight");
    await engine.evaluate(() => (window as unknown as EngineWindow).editor.addRowAbove(1));
    await expect.poll(async () => (await tableOf(ben)).cells).toHaveLength(6);
    await sent(page);
    await page.keyboard.press("ControlOrMeta+z");
    for (const who of [page, ben]) await expect.poll(async () => (await tableOf(who)).cells).toEqual(FILLED);
    await sent(page);
    await page.keyboard.type("x");
    await expect.poll(async () => (await tableOf(ben)).text).toContain("x");
    for (const text of FILLED) expect((await tableOf(ben)).cells?.join()).toContain(text);
  });

/** Setzt den Cursor in die neue Zelle der ersten Zeile. */
const enterNewCell = async (page: Page) =>
  (await engineOf(page)).evaluate(() => {
    const { Content, Slides } = (window as unknown as EngineWindow).editor.WordControl.m_oLogicDocument;
    const table =
      Content?.find(({ TableGrid }) => TableGrid) ??
      Slides?.[0]?.cSld.spTree.map(({ graphicObject }) => graphicObject).find(Boolean);
    const cell = table?.Content?.[0]?.Content[2]?.Content;
    cell?.MoveCursorToEndPos(false);
    cell?.SetThisElementCurrent(false);
  });

// Ausgewählt ist Text in einer Zelle, keine Zelle; die Zelle geht mit der Spalte.
for (const { kind, author } of [
  { kind: "Präsentation", author: "Anna" },
  { kind: "Dokument", author: "Ben" },
] as const)
  test(`undoing a new column with ${author}'s text selected in it shows the right columns (${kind}, #579)`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, engine, errors } = await withTable({ page, browser }, testInfo, kind, [
      "wichtig",
      "",
      "",
      "",
    ]);
    await engine.evaluate(() => (window as unknown as EngineWindow).editor.addColumnRight(1));
    await expect.poll(() => tableOf(ben)).toMatchObject({ columns: 3 });
    await sent(page);
    const writer = author === "Anna" ? page : ben;
    await writer.bringToFront();
    if (writer === ben && kind === "Dokument")
      await ben.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await enterNewCell(writer);
    await writer.keyboard.type("neu", { delay: 30 });
    await sent(writer);
    for (const who of [page, ben])
      await expect.poll(async () => (await tableOf(who)).cells).toEqual(["wichtig", "", "neu", "", "", ""]);
    await page.bringToFront();
    await enterNewCell(page);
    await page.keyboard.press("Shift+Home");

    // Wie viele Schritte „neu“ war, bestimmt die Engine; der letzte ist die Spalte.
    await expect(async () => {
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(500);
      await sent(page);
      expect((await tableOf(page)).columns).toBe(2);
    }).toPass({ intervals: [100], timeout: 20_000 });
    await expect.poll(async () => (await tableOf(ben)).columns).toBe(2);
    await expect.poll(() => tableOf(page)).toMatchObject({ columns: 2, drawn: 2 });
    await page.keyboard.type("danach", { delay: 30 });
    for (const who of [page, ben]) {
      await expect.poll(async () => (await tableOf(who)).text).toContain("danach");
      expect((await tableOf(who)).text).toContain("wichtig");
    }
    expect(errors).toEqual([]);
  });

test("undoing a new column selected from the paragraph below shows the right columns (#579)", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, engine, errors } = await withTable({ page, browser }, testInfo, "Dokument", FILLED);
  // Rechtsbündig steht der Cursor darunter auf der Höhe der letzten Spalte.
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("ControlOrMeta+r");
  await page.keyboard.type("unten", { delay: 30 });
  await sent(page);
  await page.keyboard.press("ArrowUp");
  await engine.evaluate(() => (window as unknown as EngineWindow).editor.addColumnRight(1));
  await expect.poll(() => tableOf(ben)).toMatchObject({ columns: 3 });
  await sent(page);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("ControlOrMeta+z");
  for (const who of [page, ben])
    await expect.poll(() => tableOf(who)).toMatchObject({ columns: 2, drawn: 2, cells: FILLED });
  expect(errors).toEqual([]);
});

for (const kind of ["Dokument", "Präsentation"] as const)
  test(`text typed after undoing a column next to merged cells is visible (${kind}, #579)`, async ({
    page,
    browser,
  }, testInfo) => {
    const { ben, engine, errors } = await withTable({ page, browser }, testInfo, kind, [
      "eins",
      "zwei",
      "",
      "",
    ]);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await engine.evaluate(() => {
      const { editor } = window as unknown as EngineWindow;
      editor.selectColumn();
      editor.MergeCells();
    });
    await sent(page);
    await engine.evaluate(() => (window as unknown as EngineWindow).editor.addColumnRight(1));
    await expect.poll(() => tableOf(ben)).toMatchObject({ columns: 3 });
    await sent(page);
    await page.keyboard.press("ControlOrMeta+z");
    for (const who of [page, ben]) await expect.poll(() => tableOf(who)).toMatchObject({ columns: 2 });
    await sent(page);
    await page.keyboard.type("sichtbar", { delay: 30 });
    for (const who of [page, ben])
      await expect.poll(async () => (await tableOf(who)).text).toContain("sichtbar");
    expect((await tableOf(ben)).hidden).toBe("");
    expect(errors).toEqual([]);
  });
