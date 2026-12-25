/**
 * Dragging a table's handles by touch in the mobile view (word-mobile-view.ts). The view sets a table
 * narrower than the page, and the engine writes the sizes on the screen into the document, for all columns:
 * a table came out about half as wide.
 */
import { forgetSizes, forPage, type LaidOutDocument, type Resizable } from "./word-mobile-view";

/** common/Drawings/Metafile.js `CTableMarkup`: the columns of a row and the rows of a page, as laid out in mm. */
type TableMarkup = {
  Internal: { RowIndex: number; CellIndex: number; PageNum: number };
  Cols: number[];
  Rows: { H: number }[];
  CreateDublicate(): TableMarkup;
};

/** word/Editor/DocumentContent.js `CDocumentContent`: what is in a cell. */
type CellContent = {
  X: number;
  Y: number;
  XLimit: number;
  YLimit: number;
  /** Takes along how it is laid out, begins a new layout, and puts the first one back. */
  SaveRecalculateObject(): object;
  PrepareRecalculateObject(): void;
  LoadRecalculateObject(saved: object): void;
  Reset(x: number, y: number, xLimit: number, yLimit: number): void;
  Recalculate_Page(page: number, isStart: boolean): unknown;
  Get_PageBounds(page: number, height: undefined, isForFrame: boolean): { Bottom: number };
};

/** word/Editor/Table/TableCell.js `CTableCell` */
type Cell = {
  Content: CellContent;
  /** How wide its content is, kept until the document is laid out again. */
  CachedMinMax: { RecalcId: number };
  Row: Row;
  Index: number;
  GetTable(): Table;
  GetGridSpan(): number;
  GetMargins(): Record<"Left" | "Right" | "Top", { W: number }>;
  IsVerticalText(): boolean;
};

/** word/Editor/Table/TableRow.js `CTableRow` */
type Row = {
  Content: Cell[];
  GetBefore(): { Grid: number };
  Get_Height(): { Value: number; HRule: number };
};

/** word/Editor/Table.js `CTable`, as far as its columns and rows are dragged. */
type Table = {
  Content: Row[];
  Markup: TableMarkup;
  Pages: { FirstRow: number }[];
  /** The document, or what is in a cell, a text box or a content control. */
  Parent: { IsTableCellContent(returnCell: true): Cell | null; Is_DrawingShape(): boolean };
  RecalcInfo: { TableGrid: boolean; TableBorders: boolean };
  /** How high each row is on each page it is on. */
  RowsInfo: { H: Record<number, number> }[];
  /** Where each column ends, in mm; before the first one at -1. */
  TableSumGrid: Record<number, number>;
  TableWidthRange: number;
  MaxTopBorder: number[];
  MaxBotMargin: number[];
  GetLogicDocument(): LaidOutDocument | null;
  GetAllParagraphs(options: { All: true }): Resizable[];
  GetAllTables(): Table[];
  /** How many times as wide the view that shows sets the table as the page. */
  getLayoutScaleCoefficient(): number;
  Get_SectPr(): { GetMinColumnWidth(): number };
  /** Over how many rows a cell goes from this one down. */
  Internal_GetVertMergeCount(row: number, column: number, span: number): number;
  /** The cell that begins at this row or above and goes down to it. */
  Internal_Get_StartMergedCell(row: number, column: number, span: number): Cell | null;
  private_RecalculateGrid(fields?: { X: number; Y: number; XLimit: number; YLimit: number }): void;
  private_UpdateTableMarkup(row: number, cell: number, page: number): void;
};

export type DraggedTableClass = {
  prototype: {
    /** Takes the column or row before border `index` as large as it was dragged. */
    Update_TableMarkupFromRuler(this: Table, to: TableMarkup, isColumn: boolean, index: number): void;
  };
};

const cellAround = (table: Table): Cell | null => table.Parent.IsTableCellContent(true);

/** The tables around a table from the outside in, and the table itself. */
const withTablesAround = (table: Table): Table[] => {
  const cell = cellAround(table);
  return cell ? [...withTablesAround(cell.GetTable()), table] : [table];
};

/** The column of the grid a cell begins at. */
const firstColumn = ({ Row, Index }: Cell): number =>
  Row.Content.slice(0, Index).reduce((sum, cell) => sum + cell.GetGridSpan(), Row.GetBefore().Grid);

/** How wide the text in a cell may be; its table's columns are laid out. */
const widthIn = (cell: Cell): number => {
  const grid = cell.GetTable().TableSumGrid;
  const from = firstColumn(cell);
  const { Left, Right } = cell.GetMargins();
  return (grid[from + cell.GetGridSpan() - 1] ?? 0) - (grid[from - 1] ?? 0) - Left.W - Right.W;
};

/**
 * How wide a table may be on the page (Table.js private_CalculateTableWidthRange). A text box is `scale` times
 * as wide in the mobile view.
 */
const roomOnPage = (table: Table, scale: number): number => {
  const cell = cellAround(table);
  if (cell) return widthIn(cell);
  return table.Parent.Is_DrawingShape()
    ? table.TableWidthRange / scale
    : table.Get_SectPr().GetMinColumnWidth();
};

/** What the engine has laid out of the table is worked out anew the next time it needs it. */
const forgetTable = (table: Table): void => {
  for (const paragraph of table.GetAllParagraphs({ All: true })) forgetSizes(paragraph);
  for (const { RecalcInfo, Content } of table.GetAllTables()) {
    RecalcInfo.TableGrid = true;
    // The cells take their place from the columns only with the borders.
    RecalcInfo.TableBorders = true;
    for (const cell of Content.flatMap((row) => row.Content)) cell.CachedMinMax.RecalcId = -1;
  }
};

/**
 * Runs `change` with the table's columns as wide as on the page. Only the tables are worked out for that, not
 * the document: in a long one that took so long that the engine took the finger for a long press.
 */
const withPageColumns = (document: LaidOutDocument, table: Table, change: () => void): void => {
  const tables = withTablesAround(table);
  const outermost = tables[0] ?? table;
  const scale = table.getLayoutScaleCoefficient();
  const rooms = tables.map(({ TableWidthRange }) => TableWidthRange);
  try {
    forPage(document, () => {
      forgetTable(outermost);
      for (const each of tables) {
        const room = roomOnPage(each, scale);
        each.TableWidthRange = room;
        each.private_RecalculateGrid({ X: 0, Y: 0, XLimit: room, YLimit: 0 });
      }
      change();
    });
  } finally {
    forgetTable(outermost);
    for (const [index, each] of tables.entries()) {
      each.TableWidthRange = rooms[index] ?? each.TableWidthRange;
      each.private_RecalculateGrid();
    }
  }
};

/** common/commonDefines.js `linerule_Exact`: the row is as high as it says, whatever is in it. */
const EXACT = 2;

/** How high what is in a cell is on the page, laid out for a moment. */
const heightOnPage = ({ Content }: Cell, width: number): number => {
  const { X, Y, XLimit, YLimit } = Content;
  const shown = Content.SaveRecalculateObject();
  Content.PrepareRecalculateObject();
  Content.Reset(0, 0, width, 10000);
  Content.Recalculate_Page(0, true);
  const height = Content.Get_PageBounds(0, undefined, true).Bottom;
  // The engine lays the cell out again only where the row changes, not if it gets the height it has.
  Content.Reset(X, Y, XLimit, YLimit);
  Content.LoadRecalculateObject(shown);
  return height;
};

/** How high a row is on the page, with the columns laid out for that. */
const rowHeight = (table: Table, index: number): number => {
  const row = table.Content[index];
  if (!row) return 0;
  const { Value, HRule } = row.Get_Height();
  if (HRule === EXACT) return Value;
  const heights = row.Content.map((cell) => {
    const at = [index, firstColumn(cell), cell.GetGridSpan()] as const;
    // A cell over several rows counts for the last one, as far as the rows above do not hold it.
    const from = table.Internal_GetVertMergeCount(...at) === 1 && table.Internal_Get_StartMergedCell(...at);
    if (!from || from.IsVerticalText()) return 0;
    const first = table.Content.indexOf(from.Row);
    const above = table.Content.slice(first, index).map((_, row) => rowHeight(table, first + row));
    const borders = (table.MaxBotMargin[index] ?? 0) + (table.MaxTopBorder[first] ?? 0);
    const height = heightOnPage(from, widthIn(from)) + from.GetMargins().Top.W + borders;
    return above.reduce((rest, higher) => rest - higher, height);
  });
  return Math.max(Value, ...heights);
};

/**
 * Has the handles of a table write the sizes of the page: the column or row gets as many times larger there as
 * it was dragged on the screen, and the others keep their size, as when the pages show.
 */
export const dragTableOnPages = ({ prototype }: DraggedTableClass): void => {
  const drag = prototype.Update_TableMarkupFromRuler;
  prototype.Update_TableMarkupFromRuler = function (to, isColumn, index) {
    const document = this.GetLogicDocument();
    if (!document?.Layout.IsReadMode()) return drag.call(this, to, isColumn, index);
    const { RowIndex, CellIndex, PageNum } = to.Internal;
    const at = index - 1;
    const row = (this.Pages[PageNum]?.FirstRow ?? 0) + at;
    const sizeOf = ({ Cols, Rows }: TableMarkup): number => (isColumn ? Cols[at] : Rows[at]?.H) ?? 0;
    // A row can go on over several pages of the screen; the handle is at the end of one of its parts.
    const shown = isColumn
      ? sizeOf(this.Markup)
      : Object.values(this.RowsInfo[row]?.H ?? {}).reduce((sum, part) => sum + part, 0);
    const grown = 1 + (sizeOf(to) - sizeOf(this.Markup)) / shown;
    withPageColumns(document, this, () => {
      this.private_UpdateTableMarkup(RowIndex, CellIndex, PageNum);
      const onPage = this.Markup.CreateDublicate();
      if (isColumn) onPage.Cols[at] = sizeOf(onPage) * grown;
      else onPage.Rows[at] = { ...onPage.Rows[at], H: rowHeight(this, row) * grown };
      drag.call(this, onPage, isColumn, index);
    });
  };
};
