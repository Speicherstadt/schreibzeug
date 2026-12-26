/** What cell-saving.ts reads and changes in the spreadsheet engine, and the editor of an open cell. */

/** cell/model/Text: a piece of a cell's text with one format. */
export interface CellFragment {
  clone(): CellFragment;
  /** Makes the text from the characters typed. */
  initText(): void;
}

/** cell/model/FormulaObjects/parserFormula.js `parserFormula` */
export interface CellFormula {
  /** The cells an array formula fills, also one that spills into its neighbours. */
  getArrayFormulaRef(): { r1: number; c1: number; r2: number; c2: number } | null | undefined;
  /** The same cells, if the formula spills on its own and is not entered as an array formula. */
  getDynamicRef(): object | null | undefined;
  /** The metadata of its cells; it marks a formula that spills. */
  getCm(): number | null | undefined;
  setCm(mark: number | null | undefined): void;
  /** Both true: the formula has no room to spill and shows `#SPILL!`. */
  aca: boolean | undefined;
  ca: boolean | undefined;
  /** The last result; null before it is calculated. */
  value: { getDimensions(isRealSize: true): { row: number; col: number } | null } | null;
}

/** cell/model/Workbook.js `Cell`: a cell of the sheet, valid only inside `_getCell`. */
export interface SheetCell {
  type: unknown;
  number: number | null;
  text: string | null;
  multiText: unknown;
  textIndex: unknown;
  xfs: unknown;
  formulaParsed: CellFormula | null;
  isDirty: boolean;
  isCalc: boolean;
  /** Sets the content alone: no history, and formulas that depend on the cell do not hear of it. */
  setValueForValidation(
    fragments: CellFragment[],
    formula: string | null,
    answer: (isValid: boolean) => void,
  ): void;
  /** Takes the number format from the cells a formula refers to. */
  _adjustCellFormat(): void;
  setWrap(wraps: boolean): void;
}

/** cell/model/Workbook.js `Worksheet` */
export interface CellSheet {
  getId(): string;
  _getCell(row: number, column: number, action: (cell: SheetCell) => void): void;
  getDataValidation(
    column: number,
    row: number,
  ): { allowBlank: boolean; checkValue(cell: SheetCell, sheet: CellSheet): boolean } | null;
  dynamicArrayManager: {
    /** The cells the formula would fill if entered; null if it has a single result. */
    getDynamicRangeByFormula(formula: CellFormula): { isOneCell(): boolean } | null;
  };
  /** Formatted tables. */
  TableParts: { Ref: { r1: number; c1: number; c2: number }; isHeaderRow(): boolean }[] | null;
}

/** cell/view/CellEditorView.js: the cell being typed into. */
export interface CellEditorView {
  isOpened: boolean;
  /** Whether it is typed into the formula bar. */
  isTopLineActive: boolean;
  /** The steps of the open entry that can be undone; empty before anything is typed. */
  undoList: unknown[];
  /** true while the font for the formula bar's new text loads; the text is read after that. */
  loadFonts: boolean;
  input: HTMLTextAreaElement;
  getText(): string;
  textRender: { getEndOfText(): number };
  replaceText(pos: number, len: number, text: string): number;
  /** Setzt das Eingabefeld nach dem Rollen wieder über seine Zelle. */
  move(): void;
  /** false, also for `callback`: the cell stays open, as with a formula the engine does not accept. */
  close(saveValue?: boolean, callback?: (isClosed: boolean) => void): boolean | undefined;
  options: { fragments: CellFragment[]; bbox: { r1: number; c1: number } };
  isStartCompositeInput(): boolean;
}
