import { describe, expect, it } from "vitest";
import { type DraggedTableClass, dragTableOnPages } from "../src/word-mobile-table";

type Dragged = ThisParameterType<DraggedTableClass["prototype"]["Update_TableMarkupFromRuler"]> &
  DraggedTableClass["prototype"];

/** word/Editor/Table.js: the engine lays a table out for `Layout`, on the screen half as wide as on the page. */
const engine = (view: "Print" | "Read", { columns = [80, 60], room = 160, text = 5 } = {}) => {
  const layouts = {
    Print: { scale: 1, IsReadMode: () => false },
    Read: { scale: 0.5, IsReadMode: () => true },
  };
  const document = { Layout: layouts[view], Layouts: layouts };
  const written: { sizes: (number | undefined)[]; index: number; room: number }[] = [];
  const forgotten: string[] = [];
  const Table = {
    prototype: {
      Update_TableMarkupFromRuler(this: Dragged, to: Dragged["Markup"], isColumn: boolean, index: number) {
        const sizes = isColumn ? to.Cols : to.Rows.map(({ H }) => H);
        written.push({ sizes, index, room: this.TableWidthRange });
      },
    },
  };
  dragTableOnPages(Table as unknown as DraggedTableClass);

  /** Three rows; on the screen the second page starts at the second one. */
  const table = (around: unknown = null, inBox = false) => {
    const markup = () => {
      const cols = columns.map((width) => width * document.Layout.scale);
      const rows = [{ H: 8 }, { H: 8 }];
      return { Internal: { RowIndex: 1, CellIndex: 0, PageNum: 1 }, Cols: cols, Rows: rows };
    };
    const withCopy = (made: ReturnType<typeof markup>): Dragged["Markup"] => ({
      ...made,
      CreateDublicate: () => withCopy(structuredClone(made)),
    });
    const made = Object.assign(Object.create(Table.prototype), {
      Markup: withCopy(markup()),
      Pages: [{ FirstRow: 0 }, { FirstRow: 1 }],
      Parent: { IsTableCellContent: () => around, Is_DrawingShape: () => inBox },
      RecalcInfo: { TableGrid: false },
      TableSumGrid: {},
      TableWidthRange: 77,
      MaxTopBorder: [0, 0, 0],
      MaxBotMargin: [1, 1, 1],
      GetLogicDocument: () => document,
      GetAllParagraphs: () => [
        { RecalcCompiledPr: () => forgotten.push("sizes"), Recalc_RunsCompiledPr: () => {} },
      ],
      GetAllTables: () => [made],
      getLayoutScaleCoefficient: () => document.Layout.scale,
      Get_SectPr: () => ({ GetMinColumnWidth: () => room }),
      Internal_GetVertMergeCount: () => 1,
      private_RecalculateGrid() {
        let end = 0;
        const ends = columns.map((width) => (end += width * document.Layout.scale));
        this.TableSumGrid = { [-1]: 0, ...ends };
      },
      private_UpdateTableMarkup() {
        this.Markup = withCopy(markup());
      },
    }) as Dragged;
    made.Content = [0, 1, 2].map(() => {
      const row = {
        GetBefore: () => ({ Grid: 0 }),
        Get_Height: () => ({ Value: 0 }),
      } as Dragged["Content"][0];
      row.Content = columns.map((_, index) => ({
        Content: {
          Reset: () => {},
          Recalculate_Page: () => {},
          Get_PageBounds: () => ({ Bottom: text / document.Layout.scale }),
        },
        CachedMinMax: { RecalcId: 3 },
        Row: row,
        Index: index,
        GetTable: () => made,
        GetGridSpan: () => 1,
        GetMargins: () => ({ Left: { W: 2 }, Right: { W: 2 }, Top: { W: 0 } }),
        IsVerticalText: () => false,
      }));
      return row;
    });
    return made;
  };
  return { document, layouts, written, forgotten, table };
};

describe("dragging a table's handle", () => {
  it("makes the column as many times wider on the page, and keeps the others", () => {
    const { table, written } = engine("Read");
    const dragged = table();
    const to = dragged.Markup.CreateDublicate();
    to.Cols[0] = 50;
    dragged.Update_TableMarkupFromRuler(to, true, 1);
    expect(written).toEqual([{ sizes: [100, 60], index: 1, room: 160 }]);
  });

  it("makes the row as many times higher as its text is on the page", () => {
    const { table, written } = engine("Read");
    const dragged = table();
    const to = dragged.Markup.CreateDublicate();
    to.Rows[1] = { H: 16 };
    dragged.Update_TableMarkupFromRuler(to, false, 2);
    // 5 mm of text and a margin of 1 mm, twice as high; the row before keeps its size.
    expect(written).toEqual([{ sizes: [8, 12], index: 2, room: 160 }]);
  });

  it("gives a table in a cell the room the cell has on the page", () => {
    const { table, written } = engine("Read");
    const outer = table();
    const inner = table(outer.Content[1]?.Content[1]);
    inner.Update_TableMarkupFromRuler(inner.Markup.CreateDublicate(), true, 1);
    // The second column of 60 mm without its margins of 2 mm.
    expect(written[0]?.room).toBe(56);
    expect(outer.TableWidthRange).toBe(77);
  });

  it("gives a table in a text box the room the box has on the page", () => {
    const { table, written } = engine("Read");
    const dragged = table(null, true);
    dragged.Update_TableMarkupFromRuler(dragged.Markup.CreateDublicate(), true, 1);
    expect(written[0]?.room).toBe(154);
  });

  it("leaves the table laid out for the mobile view, with nothing kept from the page", () => {
    const { table, document, layouts, forgotten } = engine("Read");
    const dragged = table();
    dragged.Update_TableMarkupFromRuler(dragged.Markup.CreateDublicate(), true, 1);
    expect(document.Layout).toBe(layouts.Read);
    expect(dragged.TableWidthRange).toBe(77);
    expect(dragged.TableSumGrid).toEqual({ [-1]: 0, 0: 40, 1: 70 });
    expect(dragged.Content[0]?.Content[0]?.CachedMinMax.RecalcId).toBe(-1);
    // Once before it is worked out for the page, once after.
    expect(forgotten).toHaveLength(2);
  });

  it("leaves the engine alone on the pages", () => {
    const { table, written, forgotten } = engine("Print");
    const dragged = table();
    const to = dragged.Markup.CreateDublicate();
    to.Cols[0] = 90;
    dragged.Update_TableMarkupFromRuler(to, true, 1);
    expect(written).toEqual([{ sizes: [90, 60], index: 1, room: 77 }]);
    expect(forgotten).toHaveLength(0);
  });
});
