import { describe, expect, it } from "vitest";
import { type DraggedTableClass, dragTableOnPages } from "../src/word-mobile-table";

type Dragged = ThisParameterType<DraggedTableClass["prototype"]["Update_TableMarkupFromRuler"]> &
  DraggedTableClass["prototype"];
type EngineCell = Dragged["Content"][0]["Content"][0];

/** A cell by the area its text takes: `area / width` high, so half as wide is twice as high. */
type CellSpec = { area: number; span?: number; goesOn?: boolean; vertical?: boolean };
type RowSpec = {
  cells: CellSpec[];
  /** Columns of the grid left out before the first cell. */
  before?: number;
  height?: { Value: number; HRule: number };
  /** How high the row shows on each page of the screen it is on. */
  shown?: number[];
};
type TableSpec = { rows?: RowSpec[]; around?: EngineCell | null; inBox?: boolean };

const AUTO = { Value: 0, HRule: 0 };
const EXACT = 2;
/** Text 10 mm high on the page, in columns of 80 and 60 mm less 4 mm of margins. */
const LEFT = 760;
const RIGHT = 560;

/** word/Editor/Table.js: the engine lays a table out for `Layout`, on the screen half as wide as on the page. */
const engine = (view: "Print" | "Read") => {
  const layouts = {
    Print: { scale: 1, IsReadMode: () => false },
    Read: { scale: 0.5, IsReadMode: () => true },
  };
  const document = { Layout: layouts[view], Layouts: layouts };
  const written: { size: number | undefined; index: number; room: number }[] = [];
  const forgotten: string[] = [];
  const rooms: (number | undefined)[] = [];
  const drag = {
    run(this: Dragged, to: Dragged["Markup"], isColumn: boolean, index: number) {
      const size = isColumn ? to.Cols[index - 1] : to.Rows[index - 1]?.H;
      written.push({ size, index, room: this.TableWidthRange });
    },
  };
  const Table = {
    prototype: {
      Update_TableMarkupFromRuler(this: Dragged, ...args: [Dragged["Markup"], boolean, number]) {
        drag.run.apply(this, args);
      },
    },
  };
  dragTableOnPages(Table as unknown as DraggedTableClass);

  const contentOf = (area: number) => {
    // Laid out at x 7 when the test begins; `lines` stands for all the engine keeps of it.
    const content = { X: 7, Y: 3, XLimit: 40, YLimit: 90, lines: "screen", height: 0 };
    return Object.assign(content, {
      SaveRecalculateObject: () => ({ lines: content.lines }),
      PrepareRecalculateObject: () => {
        content.lines = "";
      },
      LoadRecalculateObject: (saved: object) => Object.assign(content, saved),
      Reset: (X: number, Y: number, XLimit: number, YLimit: number) =>
        Object.assign(content, { X, Y, XLimit, YLimit }),
      Recalculate_Page: () => {
        if (content.lines) return;
        content.lines = "page";
        content.height = area / (content.XLimit - content.X);
      },
      Get_PageBounds: () => ({ Bottom: content.height }),
    });
  };

  /** Columns of 80 and 60 mm; on the screen the second page starts at the second row. */
  const table = ({
    rows = [LEFT, 2 * LEFT, 3 * LEFT].map((area) => ({ cells: [{ area }, { area: RIGHT }] })),
    around = null,
    inBox = false,
  }: TableSpec = {}): Dragged => {
    const columns = () => [80, 60].map((width) => width * document.Layout.scale);
    const shown = rows.map(({ shown: parts = [20] }) => parts);
    const markup = (): Dragged["Markup"] => ({
      Internal: { RowIndex: 1, CellIndex: 0, PageNum: 1 },
      Cols: columns(),
      Rows: shown.slice(1).map((parts) => ({ H: parts.at(-1) ?? 0 })),
      CreateDublicate: () => markup(),
    });
    const cellAt = (row: number, column: number) =>
      made.Content[row]?.Content.find((_, index) => startOf(row, index) === column);
    const startOf = (row: number, index: number) =>
      (rows[row]?.cells.slice(0, index) ?? []).reduce(
        (sum, { span = 1 }) => sum + span,
        rows[row]?.before ?? 0,
      );
    const goesOn = (row: number, column: number) =>
      rows[row]?.cells.some((cell, index) => cell.goesOn && startOf(row, index) === column) ?? false;
    const made = Object.assign(Object.create(Table.prototype), {
      Markup: markup(),
      Pages: [{ FirstRow: 0 }, { FirstRow: 1 }],
      RowsInfo: shown.map((parts) => ({ H: { ...parts } })),
      Parent: { IsTableCellContent: () => around, Is_DrawingShape: () => inBox },
      RecalcInfo: { TableGrid: false, TableBorders: false },
      TableSumGrid: {},
      TableWidthRange: 77,
      MaxTopBorder: rows.map(() => 0),
      MaxBotMargin: rows.map(() => 1),
      GetLogicDocument: () => document,
      GetAllParagraphs: () => [
        { RecalcCompiledPr: () => forgotten.push("sizes"), Recalc_RunsCompiledPr: () => {} },
      ],
      GetAllTables: () => [made],
      getLayoutScaleCoefficient: () => document.Layout.scale,
      Get_SectPr: () => ({ GetMinColumnWidth: () => 160 }),
      Internal_GetVertMergeCount: (row: number, column: number) => {
        let count = 1;
        while (goesOn(row + count, column)) count += 1;
        return count;
      },
      Internal_Get_StartMergedCell: (row: number, column: number) => {
        let first = row;
        while (goesOn(first, column)) first -= 1;
        return cellAt(first, column);
      },
      private_RecalculateGrid(fields?: { XLimit: number }) {
        // The engine works the columns out only when told to.
        if (!this.RecalcInfo.TableGrid) return;
        this.RecalcInfo.TableGrid = false;
        rooms.push(fields?.XLimit);
        let end = 0;
        const ends = columns().map((width) => (end += width));
        this.TableSumGrid = { [-1]: 0, ...ends };
      },
      private_UpdateTableMarkup() {
        this.Markup = markup();
      },
    }) as Dragged;
    made.Content = rows.map(({ before = 0, height = AUTO, cells }) => {
      const row = {
        GetBefore: () => ({ Grid: before }),
        Get_Height: () => height,
      } as Dragged["Content"][0];
      row.Content = cells.map(({ area, span = 1, vertical = false }, index) => ({
        Content: contentOf(area),
        CachedMinMax: { RecalcId: 3 },
        Row: row,
        Index: index,
        GetTable: () => made,
        GetGridSpan: () => span,
        GetMargins: () => ({ Left: { W: 2 }, Right: { W: 2 }, Top: { W: 3 } }),
        IsVerticalText: () => vertical,
      }));
      return row;
    });
    return made;
  };
  /** Drags the handle at the end of a row of the screen's second page `by` mm down. */
  const dragRow = (dragged: Dragged, index: number, by: number) => {
    const to = dragged.Markup.CreateDublicate();
    to.Rows[index - 1] = { H: (to.Rows[index - 1]?.H ?? 0) + by };
    dragged.Update_TableMarkupFromRuler(to, false, index);
    return written.at(-1)?.size;
  };
  return { document, layouts, written, forgotten, rooms, drag, table, dragRow };
};

describe("dragging a table's column", () => {
  it("makes it as many times wider on the page, and keeps the others", () => {
    const { table, written, rooms } = engine("Read");
    const dragged = table();
    const to = dragged.Markup.CreateDublicate();
    to.Cols[0] = 50;
    dragged.Update_TableMarkupFromRuler(to, true, 1);
    expect(written).toEqual([{ size: 100, index: 1, room: 160 }]);
    // Once in the room on the page, then as the engine does for the view.
    expect(rooms).toEqual([160, undefined]);
  });

  it("gives a table in a cell the room the cell has on the page", () => {
    const { table, written } = engine("Read");
    const outer = table({ rows: [{ before: 1, cells: [{ area: RIGHT }] }] });
    const inner = table({ around: outer.Content[0]?.Content[0] ?? null });
    inner.Update_TableMarkupFromRuler(inner.Markup.CreateDublicate(), true, 1);
    // The second column of 60 mm without its margins of 2 mm.
    expect(written[0]?.room).toBe(56);
    expect(outer.TableWidthRange).toBe(77);
  });

  it("gives a table in a text box the room the box has on the page", () => {
    const { table, written } = engine("Read");
    const dragged = table({ inBox: true });
    dragged.Update_TableMarkupFromRuler(dragged.Markup.CreateDublicate(), true, 1);
    expect(written[0]?.room).toBe(154);
  });

  it("leaves the engine alone on the pages", () => {
    const { table, written, forgotten } = engine("Print");
    const dragged = table();
    const to = dragged.Markup.CreateDublicate();
    to.Cols[0] = 90;
    dragged.Update_TableMarkupFromRuler(to, true, 1);
    expect(written).toEqual([{ size: 90, index: 1, room: 77 }]);
    expect(forgotten).toHaveLength(0);
  });
});

/** The margins above and below the text of a row. */
const MARGINS = 3 + 1;

describe("dragging a table's row", () => {
  it("makes it as many times higher as its text is on the page", () => {
    const { table, dragRow } = engine("Read");
    // The third row, from 20 to 30 mm: its text is 30 mm high in 76 mm of width.
    expect(dragRow(table(), 2, 10)).toBeCloseTo((30 + MARGINS) * 1.5);
  });

  it("reckons with all parts of a row that goes on over pages of the screen", () => {
    const { table, dragRow } = engine("Read");
    const cells = [{ area: LEFT }, { area: RIGHT }];
    const dragged = table({ rows: [{ cells }, { cells, shown: [35, 5] }] });
    expect(dragRow(dragged, 1, 10)).toBeCloseTo((10 + MARGINS) * 1.25);
  });

  it("keeps to the height a row is set to", () => {
    const { table, dragRow } = engine("Read");
    const cells = [{ area: LEFT }, { area: RIGHT }];
    const rowWith = (height: RowSpec["height"]) =>
      table({ rows: [{ cells }, { cells, height: height ?? AUTO }] });
    expect(dragRow(rowWith({ Value: 40, HRule: 1 }), 1, 10)).toBeCloseTo(60);
    expect(dragRow(rowWith({ Value: 6, HRule: 1 }), 1, 10)).toBeCloseTo((10 + MARGINS) * 1.5);
    expect(dragRow(rowWith({ Value: 6, HRule: EXACT }), 1, 10)).toBeCloseTo(9);
  });

  it("lays merged cells out as wide as they are, and leaves out vertical text", () => {
    const { table, dragRow } = engine("Read");
    const first = { cells: [{ area: LEFT }, { area: RIGHT }] };
    // Both columns: 136 mm of width.
    const merged = table({ rows: [first, { cells: [{ area: 1360, span: 2 }] }] });
    expect(dragRow(merged, 1, 20)).toBeCloseTo((10 + MARGINS) * 2);
    // Only the second column: 56 mm.
    const pushed = table({ rows: [first, { before: 1, cells: [{ area: 1120 }] }] });
    expect(dragRow(pushed, 1, 20)).toBeCloseTo((20 + MARGINS) * 2);
    const vertical = table({ rows: [first, { cells: [{ area: LEFT }, { area: 9999, vertical: true }] }] });
    expect(dragRow(vertical, 1, 20)).toBeCloseTo((10 + MARGINS) * 2);
  });

  it("counts a cell over several rows for the last one, less the rows above", () => {
    const { table, dragRow } = engine("Read");
    const rows = [
      { cells: [{ area: LEFT }, { area: RIGHT }] },
      { cells: [{ area: 5 * LEFT }, { area: RIGHT }] },
      { cells: [{ area: 0, goesOn: true }, { area: RIGHT }] },
    ];
    expect(dragRow(table({ rows }), 1, 20)).toBeCloseTo((10 + MARGINS) * 2);
    expect(dragRow(table({ rows }), 2, 20)).toBeCloseTo((50 + MARGINS - (10 + MARGINS)) * 2);
  });

  it("puts the text back where the screen has it", () => {
    const { table, dragRow } = engine("Read");
    const dragged = table();
    dragRow(dragged, 2, 10);
    // The engine lays the row out again only if its height changes.
    const { Content } = dragged.Content[2]?.Content[0] ?? {};
    expect(Content).toMatchObject({ X: 7, Y: 3, XLimit: 40, YLimit: 90, lines: "screen" });
  });
});

describe("after dragging a table's handle", () => {
  const expectScreen = ({ document, layouts, forgotten }: ReturnType<typeof engine>, dragged: Dragged) => {
    expect(document.Layout).toBe(layouts.Read);
    expect(dragged.TableWidthRange).toBe(77);
    expect(dragged.TableSumGrid).toEqual({ [-1]: 0, 0: 40, 1: 70 });
    // The engine works out again where the borders and cells are.
    expect(dragged.RecalcInfo.TableBorders).toBe(true);
    expect(dragged.Content[0]?.Content[0]?.CachedMinMax.RecalcId).toBe(-1);
    // Once before it is worked out for the page, once after.
    expect(forgotten).toHaveLength(2);
  };

  it("the table is laid out for the mobile view, with nothing kept from the page", () => {
    const fake = engine("Read");
    const dragged = fake.table();
    dragged.Update_TableMarkupFromRuler(dragged.Markup.CreateDublicate(), true, 1);
    expectScreen(fake, dragged);
  });

  it("also when the engine fails meanwhile", () => {
    const fake = engine("Read");
    const dragged = fake.table();
    fake.drag.run = () => {
      throw new Error("Absicht");
    };
    expect(() => dragged.Update_TableMarkupFromRuler(dragged.Markup.CreateDublicate(), true, 1)).toThrow();
    expectScreen(fake, dragged);
  });
});
