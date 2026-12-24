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

/** word/Editor/Paragraph/ParaDrawing.js, a picture, shape, group or chart in the text. */
type Drawing = {
  IsPicture(): boolean;
  IsShape(): boolean;
  IsGroup(): boolean;
  GetScaleCoefficient(): number;
};

/** word/Editor/Document.js `CDocument`, as far as it tells how much larger or smaller its view shows the text. */
export type ScaledDocument = {
  GetDocPosType(): number;
  GetDrawingObjects(): { getTargetDocContent(): object | null; getMajorParaDrawing(): Drawing | null };
  GetCurrentParagraph(
    ignoreSelection: boolean,
    returnSelected: false,
    options: { FirstInSelection: true },
  ): { getLayoutFontSizeCoefficient(): number } | null;
  GetDocumentLayout(): { GetFontScale(): number };
};

/** The engine area in CSS pixels and the pixel density the engine draws at. */
export type EngineScreen = { width: number; pixelRatio: number };

type MobileViewApi = Pick<WordEngineApi, "ChangeReaderMode" | "asc_SetViewRulers" | "zoomFitToWidth"> & {
  WordControl: Pick<
    WordEngineApi["WordControl"],
    "IsReaderMode" | "m_oLogicDocument" | "ReaderFontSizes" | "ReaderFontSizeCur"
  >;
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

/** docpostype_DrawingObjects (word/Editor/Document.js): the cursor is in a drawing or has selected one. */
const IN_DRAWING = 3;

/** The drawing selected as a whole, without a cursor in its text; told apart as in Document.js. */
const selectedDrawing = (document: ScaledDocument): Drawing | null => {
  const drawings = document.GetDrawingObjects();
  return document.GetDocPosType() === IN_DRAWING && !drawings.getTargetDocContent()
    ? drawings.getMajorParaDrawing()
    : null;
};

/**
 * How much larger or smaller than in the document the engine lays out the text at the cursor: by the
 * view's scale (word/Editor/Layout/ReadView.js GetFontScale), in a text box by that of the drawing, which
 * is fitted to the screen (word/Editor/Paragraph.js getLayoutFontSizeCoefficient), in a chart not at all.
 */
const textScale = (document: ScaledDocument): number => {
  const drawing = selectedDrawing(document);
  // For a picture the engine tells the text it stands in (CommonController.js getParagraphTextPr).
  if (drawing && !drawing.IsPicture())
    return drawing.IsShape() || drawing.IsGroup() ? drawing.GetScaleCoefficient() : 1;
  const paragraph = document.GetCurrentParagraph(false, false, { FirstInSelection: true });
  return paragraph?.getLayoutFontSizeCoefficient() ?? document.GetDocumentLayout().GetFontScale();
};

/**
 * The font size in the document for the one the engine tells, which in the mobile view is the size on the
 * screen (word/Editor/Run.js multiplies the scale in). Written back into the document that would change it.
 */
export const documentFontSize = (document: ScaledDocument, shown: number): number => {
  const scale = textScale(document);
  // The division leaves a rounding error, such as 23.999999999999996.
  return scale === 1 ? shown : Math.round((shown / scale) * 100) / 100;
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

type Layout = { IsReadMode(): boolean };

/** word/Editor/Paragraph.js `Paragraph`, as far as it changes the document by the sizes it is laid out with. */
type SizedParagraph = {
  GetLogicDocument(): { Layout: Layout; Layouts: { Print: Layout } } | null;
  RecalcCompiledPr(): void;
  Recalc_RunsCompiledPr(): void;
  IsCursorAtBegin(): boolean;
};

/** Indent, font size (Ctrl+] and Ctrl+[), Tab, and Backspace, which ends a list or an indent. */
const SIZE_CHANGES = ["IncreaseDecreaseIndent", "IncreaseDecreaseFontSize", "Add_Tab", "Remove"] as const;

type SizeChange = (this: SizedParagraph, ...args: unknown[]) => unknown;

export type ParagraphClass = { prototype: Record<(typeof SIZE_CHANGES)[number], SizeChange> };

/**
 * Lets the engine reckon with the document's sizes where it writes them back. It takes the next indent or
 * font size from the paragraph as laid out (Paragraph.js Get_CompiledPr2, Run.js Get_CompiledPr), which in the
 * mobile view is scaled: “larger” made 16 pt out of 11 pt, and an indent of 25 mm shrank to 12.5 mm. Here the
 * paragraph is reckoned for the pages during the change, as the engine itself does for a moment
 * (DocumentContentElementBase.js getLayoutScaleCoefficient); nothing is laid out for that.
 */
export const changeDocumentSizes = ({ prototype }: ParagraphClass): void => {
  for (const name of SIZE_CHANGES) {
    const change = prototype[name];
    prototype[name] = function (...args) {
      const document = this.GetLogicDocument();
      const view = document?.Layout;
      if (!document || !view?.IsReadMode()) return change.apply(this, args);
      // Backspace changes an indent only at the start of the paragraph; elsewhere it stays as quick as it was.
      if (name === "Remove" && !this.IsCursorAtBegin()) return change.apply(this, args);
      const reckonFor = (layout: Layout) => {
        document.Layout = layout;
        this.RecalcCompiledPr();
        this.Recalc_RunsCompiledPr();
      };
      reckonFor(document.Layouts.Print);
      try {
        return change.apply(this, args);
      } finally {
        reckonFor(view);
      }
    };
  }
};
