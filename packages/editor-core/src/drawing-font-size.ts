/**
 * The font size of the text in the selected drawings, as the document has it. The engine tells another one where a
 * text box shrinks its text to fit (word/Editor/Styles.js CheckFontScale), and for a box or a table selected as a
 * whole only that of the text the cursor was in last (word/Editor/Paragraph/Run/FontCalculator.js HandleNoSelection).
 */
import type { RunClass } from "./word-mobile-view";

type Formatting = { FontSize?: number };

/** Goes through the runs of a text until `check` returns true (word/Editor/DocumentContentBase.js, Table.js). */
type Text = { CheckRunContent(check: unknown): boolean };

type Table = Text & {
  GetSelectionArray(withMerged: boolean): { Row: number; Cell: number }[];
  GetRow(index: number): { GetCell(index: number): { GetContent(): Text } };
};

/** common/Drawings/Format/: a shape, a picture, a table's frame, a group or SmartArt, or a chart. */
type Drawing = {
  /** What a group or SmartArt consists of. */
  arrGraphicObjects?: Drawing[];
  /** The table in a frame. */
  graphicObject?: Text;
  getDocContent?(): Text | null;
  /** Only a chart changes the text of its parts. */
  applyLabelsFunction?: unknown;
  getParagraphTextPr?(): Formatting | null;
};

/** word/Editor/DocumentContent.js, Table.js */
type EditedText = {
  GetCalculatedTextPr(): Formatting | null | undefined;
  IsTextSelectionUse(): boolean;
  /** Without `addToSelect` a selection ends; false at the end of the content. */
  MoveCursorRight(addToSelect: boolean, word: boolean): boolean;
};

/** common/Drawings/CommonController.js `DrawingObjectsController`: what is selected on a slide or a page. */
export type SelectedDrawings = {
  selectedObjects: Drawing[];
  selection: { groupSelection?: { selectedObjects: Drawing[] } | null };
  /**
   * The text the cursor is in: a shape's or that of a table's cell. null where drawings or cells are selected as a
   * whole; with `orTable` the table of these cells.
   */
  getTargetDocContent(): EditedText | null;
  getTargetDocContent(updateHistory: boolean, orTable: boolean): (EditedText & Table) | null;
  getParagraphTextPr(): Formatting | null | undefined;
};

/** The engine's `AscWord`, as far as it works out the formatting of a text. */
export type TextClasses = {
  ParaRun: RunClass;
  CTextPr: { prototype: { CheckFontScale(): void } };
  /** Works out what all of a selected text has in common; what stands at the end of a paragraph counts without text. */
  FontCalculator: { Calculate(text: object, result: Formatting & { Lang: object }): void };
};

/** A run keeps the size it is drawn with (Run.js Get_CompiledPr), so meanwhile each is worked out anew. */
export const withStoredSizes = <T>(
  { ParaRun, CTextPr }: Pick<TextClasses, "ParaRun" | "CTextPr">,
  reckon: () => T,
): T => {
  const { Get_CompiledPr } = ParaRun.prototype;
  const { CheckFontScale } = CTextPr.prototype;
  ParaRun.prototype.Get_CompiledPr = function () {
    return this.Internal_Compile_Pr();
  };
  CTextPr.prototype.CheckFontScale = () => {};
  try {
    return reckon();
  } finally {
    ParaRun.prototype.Get_CompiledPr = Get_CompiledPr;
    CTextPr.prototype.CheckFontScale = CheckFontScale;
  }
};

const selectedCells = (table: Table): Text[] =>
  table.GetSelectionArray(false).map(({ Row, Cell }) => table.GetRow(Row).GetCell(Cell).GetContent());

const partsOf = (drawing: Drawing): Drawing[] => drawing.arrGraphicObjects?.flatMap(partsOf) ?? [drawing];

/** All of these texts, to the calculator one selected text. */
const asSelection = (texts: Text[]) => ({
  IsNumberingSelection: () => false,
  IsTextSelectionUse: () => true,
  IsSelectionEmpty: () => false,
  CheckSelectedRunContent: (check: unknown) => texts.some((text) => text.CheckRunContent(check)),
});

const sizeOfAll = ({ FontCalculator }: TextClasses, texts: Text[]): number | undefined => {
  const common: Formatting & { Lang: object } = { Lang: {} };
  FontCalculator.Calculate(asSelection(texts), common);
  return common.FontSize;
};

const sizeOfDrawings = (classes: TextClasses, drawings: SelectedDrawings): number | undefined => {
  const parts = (drawings.selection.groupSelection ?? drawings).selectedObjects.flatMap(partsOf);
  const charts = parts.filter((part) => part.applyLabelsFunction);
  const texts = parts
    .filter((part) => !part.applyLabelsFunction)
    .flatMap((part) => part.graphicObject ?? part.getDocContent?.() ?? []);
  const sizes = new Set(charts.map((chart) => chart.getParagraphTextPr?.()?.FontSize));
  if (texts.length > 0) sizes.add(sizeOfAll(classes, texts));
  // Without text the engine takes that around a picture (CommonController.js getParagraphTextPr).
  if (sizes.size === 0) return drawings.getParagraphTextPr()?.FontSize;
  return sizes.size === 1 ? [...sizes][0] : undefined;
};

/** null where the selection has several sizes or no text. */
export const drawingFontSize = (classes: TextClasses, drawings: SelectedDrawings): number | null =>
  withStoredSizes(classes, () => {
    const text = drawings.getTargetDocContent();
    if (text) return text.GetCalculatedTextPr()?.FontSize;
    const table = drawings.getTargetDocContent(false, true);
    return table ? sizeOfAll(classes, selectedCells(table)) : sizeOfDrawings(classes, drawings);
  }) ?? null;
