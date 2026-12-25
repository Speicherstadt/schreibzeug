/**
 * The text engine's mobile view (word/Drawing/HtmlPage.js ChangeReaderMode with isNewReaderMode):
 * the text flows in the width of the screen at a size to read and stays editable, as web-apps'
 * mobile text editor opens every document on a phone (documenteditor/mobile Main.jsx,
 * "mobile-view"). It is a layout only (word/Editor/Document.js SetDocumentReadMode,
 * word/Editor/Layout/ReadView.js, set without history): the document and the saved file stay as
 * they are. The rulers measure the page, so they go with it.
 */
import type { WordEngineApi } from "./engine-types";

export type MobileViewCommands = {
  /** Shows the text in the mobile view, or the pages again. */
  set: (on: boolean) => void;
};

type Layout = { IsReadMode(): boolean };

type InDocument = { IsUseInDocument(): boolean };

/** What keeps the sizes it was laid out with (word/Editor/Paragraph.js, Run.js). */
type Resizable = InDocument & { RecalcCompiledPr(): void; Recalc_RunsCompiledPr(): void };

type Formatted = {
  /** The formatting of the text at the cursor or of all that is selected; no size where it differs. */
  GetCalculatedTextPr(): { FontSize?: number } | null | undefined;
};

/** word/Editor/Document.js `CDocument`, as far as it goes to lay it out: `Layout` is the view that shows. */
export type LaidOutDocument = {
  Layout: Layout;
  Layouts: { Print: Layout };
  GetDocPosType(): number;
  GetAllParagraphs(options: { All: true }): Resizable[];
  GetAllTables(): (InDocument & { Recalc_CompiledPr2(): void })[];
  /** What the cursor is in, such as the drawings (word/Editor/DrawingsController.js). */
  Controller: Formatted & {
    /** The body, a header, a footnote or a text box, with what is selected in it. */
    GetCurrentTopDocContent(): {
      Selection: { Use: boolean; StartPos: number; EndPos: number };
      Content: { IsTable(): boolean }[];
    } | null;
  };
} & Formatted;

/** word/Editor/Run.js `ParaRun`, a stretch of text with the same formatting. */
export type RunClass = {
  prototype: { Get_CompiledPr(copy: boolean): object; Internal_Compile_Pr(): object };
};

/** The engine area in CSS pixels and the pixel density the engine draws at. */
export type EngineScreen = { width: number; pixelRatio: number };

/** word/Drawing/HtmlPage.js: what shows of the document. */
export type ScrolledView = {
  /** How far it is scrolled to the right and down, in pixels. */
  m_dScrollX: number;
  m_dScrollY: number;
  /** In percent; as the type 0 means a person chose it, 1 it fits the width, 2 the page. */
  m_nZoomValue: number;
  m_nZoomType: number;
  /** Reads the height to scroll in off the pages laid out. */
  CalculateDocumentSize(): void;
  /** common/Scrolls/scroll.js */
  m_oScrollHorApi: { scrollToX(x: number): void };
  m_oScrollVerApi: { scrollToY(y: number): void };
};

type MobileViewApi = Pick<
  WordEngineApi,
  "ChangeReaderMode" | "asc_SetViewRulers" | "zoom" | "zoomFitToWidth" | "zoomFitToPage"
> & {
  WordControl: Pick<
    WordEngineApi["WordControl"],
    "IsReaderMode" | "ReaderFontSizes" | "ReaderFontSizeCur" | keyof ScrolledView
  > & {
    m_oLogicDocument: LaidOutDocument &
      Pick<WordEngineApi["WordControl"]["m_oLogicDocument"], "RecalculateAllAtOnce">;
  };
};

/**
 * The mobile view's text grows with the screen's width and pixel density: word/Drawing/HtmlPage.js
 * SetNewMobileMode lays the text out on the page width divided by the density and fits that to
 * the screen, scaled by the reader font size over 16. Measured on a phone 393 px wide at density
 * 2, the size 22 gives body text of about 18 CSS pixels, five or six words a line; the engine's
 * default 16 gives 13. The size is chosen so other screens get about the same.
 */
const READING = { fontSize: 22, width: 393, pixelRatio: 2 };

/** The engine's reader font size (of `sizes`, word/Drawing/HtmlPage.js ReaderFontSizes) for this screen. */
export const readingFontSize = (sizes: readonly number[], { width, pixelRatio }: EngineScreen): number => {
  const wanted = (READING.fontSize * READING.width * READING.pixelRatio) / (width * pixelRatio);
  return sizes.reduce((best, size) => (Math.abs(size - wanted) < Math.abs(best - wanted) ? size : best));
};

/**
 * Has the engine reckon for the page while the mobile view shows, as it does itself for a moment
 * (word/Editor/DocumentContentElementBase.js getLayoutScaleCoefficient). Nothing is laid out for that.
 */
const forPage = <T>(document: LaidOutDocument, reckon: () => T): T => {
  const view = document.Layout;
  document.Layout = document.Layouts.Print;
  try {
    return reckon();
  } finally {
    document.Layout = view;
  }
};

/** docpostype_DrawingObjects (word/Editor/Document.js): the cursor is in a drawing or has selected one. */
const IN_DRAWING = 3;

/** Whether text and a table are selected together. */
const spansTable = ({ Controller }: LaidOutDocument): boolean => {
  const { Selection, Content } = Controller.GetCurrentTopDocContent() ?? {};
  if (!Selection?.Use || !Content) return false;
  const [from = 0, to = 0] = [Selection.StartPos, Selection.EndPos].sort((a, b) => a - b);
  return from < to && Content.slice(from, to + 1).some((element) => element.IsTable());
};

/**
 * For a drawing the document itself looks at the text around it (GraphicObjects.js documentUpdateInterfaceState).
 * For a selection with a table it leaves out the table's text as soon as something in it was changed
 * (word/Editor/Paragraph/Run/FontCalculator.js HandleRegularSelection).
 */
const sizeAtCursor = (document: LaidOutDocument): number | null => {
  const inDrawing = document.GetDocPosType() === IN_DRAWING;
  const at = inDrawing || spansTable(document) ? document.Controller : document;
  return at.GetCalculatedTextPr()?.FontSize ?? null;
};

/**
 * The font size in the document for the one the engine tells, which in the mobile view is the size on the
 * screen; null where the selection has several. Written back into the document the size on the screen
 * would change it. The engine works it out once more, for the page: how much the view scales differs
 * between text, text boxes, parts of a chart and the numbers of a list. The text keeps the size it was laid
 * out with (Run.js Get_CompiledPr), so meanwhile every run is worked out anew, without keeping that.
 */
export const documentFontSize = (
  { prototype }: RunClass,
  document: LaidOutDocument,
  shown: number | null,
): number | null => {
  if (!document.Layout.IsReadMode()) return spansTable(document) ? sizeAtCursor(document) : shown;
  const keptForView = prototype.Get_CompiledPr;
  prototype.Get_CompiledPr = function () {
    return this.Internal_Compile_Pr();
  };
  try {
    return forPage(document, () => sizeAtCursor(document));
  } finally {
    prototype.Get_CompiledPr = keptForView;
  }
};

export const createMobileViewCommands = (
  api: MobileViewApi,
  screen: () => EngineScreen,
): MobileViewCommands => ({
  set: (on) => {
    // ChangeReaderMode switches; the engine says which way it stands.
    if (api.WordControl.IsReaderMode() !== on) {
      // Read by SetNewMobileMode as the view comes on, so the text is laid out once, at that size;
      // IncreaseReaderFontSize would lay it out again for every step.
      if (on) {
        const sizes = api.WordControl.ReaderFontSizes;
        api.WordControl.ReaderFontSizeCur = sizes.indexOf(readingFontSize(sizes, screen()));
      }
      api.ChangeReaderMode();
    }
    api.asc_SetViewRulers(!on);
    api.zoomFitToWidth();
  },
});

/**
 * Runs `draw` on the pages, also while the mobile view shows: the PDF and printing need the
 * document's own pages. The pages are laid out at once, as word/api.js asc_Print does before it
 * prints (RecalculateAllAtOnce); the mobile view comes back afterwards.
 */
export const onPages = <T>(api: MobileViewApi, draw: () => T): T => {
  if (!api.WordControl.IsReaderMode()) return draw();
  api.ChangeReaderMode();
  api.WordControl.m_oLogicDocument.RecalculateAllAtOnce(true);
  try {
    return draw();
  } finally {
    api.ChangeReaderMode();
  }
};

/** The paragraph is worked out again before it is laid out or drawn. */
const forgetSizes = (paragraph: Resizable): void => {
  paragraph.RecalcCompiledPr();
  paragraph.Recalc_RunsCompiledPr();
};

/**
 * Lays out the mobile view as a whole, scrolled and zoomed as before. By itself the engine lays it out bit by
 * bit (word/Editor/Document.js RecalculateFromStart), shows the start of a long document until it gets there,
 * and fits the zoom to the width (word/Drawing/HtmlPage.js SetNewMobileMode).
 */
const showAgain = (
  api: MobileViewApi,
  shown: Pick<ScrolledView, "m_dScrollX" | "m_dScrollY" | "m_nZoomType" | "m_nZoomValue">,
): void => {
  const { WordControl } = api;
  WordControl.m_oLogicDocument.RecalculateAllAtOnce(true);
  if (shown.m_nZoomType === 0) api.zoom(shown.m_nZoomValue);
  if (shown.m_nZoomType === 2) api.zoomFitToPage();
  WordControl.CalculateDocumentSize();
  WordControl.m_oScrollHorApi.scrollToX(shown.m_dScrollX);
  WordControl.m_oScrollVerApi.scrollToY(shown.m_dScrollY);
};

/**
 * Runs a change that reads widths or page numbers off the laid out document on the pages, also while the
 * mobile view shows. Paragraphs and tables the change takes out of the document miss the way back to that
 * view, so their sizes are forgotten here: Undo would bring them back at those of the page. For parts of a
 * paragraph see `forgetSizesOnUndo`.
 */
export const changeOnPages = <T>(api: MobileViewApi, change: () => T): T => {
  if (!api.WordControl.IsReaderMode()) return change();
  const document = api.WordControl.m_oLogicDocument;
  const paragraphs = document.GetAllParagraphs({ All: true });
  const tables = document.GetAllTables();
  const { m_dScrollX, m_dScrollY, m_nZoomType, m_nZoomValue } = api.WordControl;
  try {
    return onPages(api, change);
  } finally {
    const isGone = (element: InDocument) => !element.IsUseInDocument();
    for (const paragraph of paragraphs.filter(isGone)) forgetSizes(paragraph);
    for (const table of tables.filter(isGone)) table.Recalc_CompiledPr2();
    showAgain(api, { m_dScrollX, m_dScrollY, m_nZoomType, m_nZoomValue });
  }
};

type ParagraphInText = Resizable & { Content: { SetParagraph(paragraph: object): void }[] };

/** common/HistoryCommon.js `CChangesBase`: what was changed; text and what holds it know their paragraph. */
type Change = { GetClass(): { GetParagraph?(): ParagraphInText | null | undefined } | null | undefined };

/** word/Editor/Document.js `CDocument`, as far as it changes the document past the commands. */
export type ChangingDocument = {
  /** F9, with `bySelection` only the fields selected or at the cursor. */
  UpdateFields(bySelection: boolean): unknown;
  GetAllFields(bySelection: boolean): unknown[];
  /** What the cursor is in. */
  GetSelectedElementsInfo(): { GetComplexFields(): unknown[] };
  /** Lays out what Undo or Redo changed. */
  UpdateAfterUndoRedo(changes: Change[]): void;
  /** word/Editor/CollaborativeEditing.js: the same after Undo of what the others already have. */
  CollaborativeEditing: { _PostUndo(state: unknown, changes: Change[]): void };
};

/**
 * F9 updates a table of contents, too; its page numbers are those of the pages. Without a field it finds
 * (as UpdateFields looks for them) nothing changes, and nothing is laid out.
 */
export const updateFieldsOnPages = (
  api: MobileViewApi,
  document: Omit<ChangingDocument, "UpdateAfterUndoRedo" | "CollaborativeEditing">,
): void => {
  const update = document.UpdateFields.bind(document);
  const hasFields = (bySelection: boolean) =>
    document.GetAllFields(bySelection).length > 0 ||
    document.GetSelectedElementsInfo().GetComplexFields().length > 0;
  document.UpdateFields = (bySelection) =>
    hasFields(bySelection) ? changeOnPages(api, () => update(bySelection)) : update(bySelection);
};

/**
 * Text that a change on the pages took out of a paragraph keeps their sizes, and Undo puts it back as it is
 * into a link or a content control. So in the mobile view the paragraphs that Undo and Redo change are
 * worked out again. In a link the text has to learn first which paragraph it is in (word/Editor/HyperlinkChanges.js
 * leaves that out), or it would be laid out at the engine's default size.
 */
export const forgetSizesOnUndo = (
  document: Pick<LaidOutDocument, "Layout"> &
    Pick<ChangingDocument, "UpdateAfterUndoRedo" | "CollaborativeEditing">,
): void => {
  const forget = (changes: Change[]) => {
    if (!document.Layout.IsReadMode()) return;
    const paragraphs = changes.map((change) => change.GetClass()?.GetParagraph?.());
    for (const paragraph of new Set(paragraphs)) {
      if (!paragraph) continue;
      for (const item of paragraph.Content) item.SetParagraph(paragraph);
      forgetSizes(paragraph);
    }
  };
  const update = document.UpdateAfterUndoRedo.bind(document);
  document.UpdateAfterUndoRedo = (changes) => {
    forget(changes);
    update(changes);
  };
  const shared = document.CollaborativeEditing;
  const updateShared = shared._PostUndo.bind(shared);
  shared._PostUndo = (state, changes) => {
    forget(changes);
    updateShared(state, changes);
  };
};

type PageEdges = {
  /** The edges of the text on a page, by the section it was laid out with unless one is given (Document.js). */
  Get_PageFields(page: number, isHeaderFooter?: boolean, section?: object): object;
};

/** word/Editor/Paragraph.js `Paragraph`, as far as it changes the document by the sizes it is laid out with. */
type SizedParagraph = Resizable & {
  GetLogicDocument(): (LaidOutDocument & PageEdges) | null;
  IsSelectionUse(): boolean;
  IsCursorAtBegin(): boolean;
  Get_SectPr(): object | null;
};

/** Indent, font size (Ctrl+] and Ctrl+[), Tab, Backspace, which ends a list or an indent, and lists. */
const SIZE_CHANGES = [
  "IncreaseDecreaseIndent",
  "IncreaseDecreaseFontSize",
  "Add_Tab",
  "Remove",
  "ApplyNumPr",
  "RemoveNumPr",
] as const;

type SizeChange = (this: SizedParagraph, ...args: unknown[]) => unknown;

export type ParagraphClass = { prototype: Record<(typeof SIZE_CHANGES)[number], SizeChange> };

/** Runs a change for the page; `forget` drops the sizes kept for the view before it, and those of the page after. */
const withDocumentSizes = <T>(document: LaidOutDocument, forget: () => void, change: () => T): T => {
  try {
    return forPage(document, () => {
      forget();
      return change();
    });
  } finally {
    forget();
  }
};

/**
 * Tab indents no further than to the right edge (Paragraph.js Add_Tab), which Get_PageFields takes from the
 * section the text was laid out with: in the mobile view the screen. Meanwhile it gets the paragraph's own.
 */
const withPageEdges = <T>(document: PageEdges, paragraph: SizedParagraph, change: () => T): T => {
  const edges = document.Get_PageFields;
  document.Get_PageFields = (page, isHeaderFooter) =>
    edges.call(document, page, isHeaderFooter, paragraph.Get_SectPr() ?? undefined);
  try {
    return change();
  } finally {
    document.Get_PageFields = edges;
  }
};

/**
 * Backspace changes an indent only at the start of the paragraph and with nothing selected (Paragraph.js
 * Remove); elsewhere it stays as quick as it was. While the engine updates a field, its old text is selected,
 * and IsCursorAtBegin would throw there.
 */
const mayChangeIndent = (paragraph: SizedParagraph): boolean =>
  !paragraph.IsSelectionUse() && paragraph.IsCursorAtBegin();

/**
 * Lets the engine reckon with the document's sizes where it writes them back. It takes the next indent or
 * font size from the paragraph as laid out (Paragraph.js Get_CompiledPr2, Run.js Get_CompiledPr), which in the
 * mobile view is scaled: “larger” made 16 pt out of 11 pt, and three steps of indent came to 12.5 mm, not 37.5.
 */
export const changeDocumentSizes = ({ prototype }: ParagraphClass): void => {
  for (const name of SIZE_CHANGES) {
    const change = prototype[name];
    prototype[name] = function (...args) {
      const document = this.GetLogicDocument();
      if (!document?.Layout?.IsReadMode()) return change.apply(this, args);
      if (name === "Remove" && !mayChangeIndent(this)) return change.apply(this, args);
      const run = () => change.apply(this, args);
      return withDocumentSizes(
        document,
        () => forgetSizes(this),
        name === "Add_Tab" ? () => withPageEdges(document, this, run) : run,
      );
    };
  }
};

/** word/Editor/Table.js `CTable`, as far as it changes its own indent by the one it is laid out with. */
type SizedTable = {
  GetLogicDocument(): LaidOutDocument | null;
  /** Whether cells are selected as such, or the whole table; otherwise the cursor or selection is in one. */
  IsCellSelection(): boolean;
  Recalc_CompiledPr2(): void;
};

export type TableClass = {
  prototype: { IncreaseDecreaseIndent(this: SizedTable, ...args: unknown[]): unknown };
};

/** The same for the indent of a table with selected cells. In a cell it is up to the paragraphs there. */
export const changeTableIndent = ({ prototype }: TableClass): void => {
  const change = prototype.IncreaseDecreaseIndent;
  prototype.IncreaseDecreaseIndent = function (...args) {
    const document = this.GetLogicDocument();
    const run = () => change.apply(this, args);
    if (!document?.Layout?.IsReadMode() || !this.IsCellSelection()) return run();
    return withDocumentSizes(document, () => this.Recalc_CompiledPr2(), run);
  };
};
