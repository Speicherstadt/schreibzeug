import { toTextColor } from "./colors";
import { commentEvents } from "./comment-state";
import type { CoreEvent } from "./core-state";
import type { CommonEventArgs, TextEventArgs, WordEventArgs } from "./engine-types";
import type { Align, Baseline, EditorEvent, TextEvent } from "./state";

/** Paragraph alignment values from common/commonDefines.js (align_Right = 0 … align_Justify = 3). */
export type AlignConstants = {
  align_Right: number;
  align_Left: number;
  align_Center: number;
  align_Justify: number;
};

export const toAlign = (value: number, constants: AlignConstants): Align | null => {
  if (value === constants.align_Left) return "left";
  if (value === constants.align_Center) return "center";
  if (value === constants.align_Right) return "right";
  if (value === constants.align_Justify) return "justify";
  return null;
};

export const fromAlign = (align: Align, constants: AlignConstants): number =>
  ({
    left: constants.align_Left,
    center: constants.align_Center,
    right: constants.align_Right,
    justify: constants.align_Justify,
  })[align];

/** common/commonDefines.js vertalign_* */
export type BaselineConstants = {
  vertalign_Baseline: number;
  vertalign_SuperScript: number;
  vertalign_SubScript: number;
};

export const toBaseline = (value: number, constants: BaselineConstants): Baseline => {
  if (value === constants.vertalign_SuperScript) return "superscript";
  if (value === constants.vertalign_SubScript) return "subscript";
  return "normal";
};

export const fromBaseline = (baseline: Baseline, constants: BaselineConstants): number =>
  ({
    normal: constants.vertalign_Baseline,
    superscript: constants.vertalign_SuperScript,
    subscript: constants.vertalign_SubScript,
  })[baseline];

/** Font names without duplicates, in the order a person looks for them. */
export const uniqueSorted = (names: string[]): string[] =>
  [...new Set(names.filter((name) => name.length > 0))].sort((a, b) => a.localeCompare(b, "de"));

/** Turns the arguments of engine events into the editor's events; null when there is nothing to tell. */
export type Translators<Events, Out> = {
  [N in keyof Events]?: (...args: Extract<Events[N], unknown[]>) => Out | null;
};

export type EventTranslators = Translators<WordEventArgs, EditorEvent>;

/**
 * The engine starts its "Disconnect" action when the connection to the other editors drops and
 * ends it once the session is restored (common/apiBase.js CoAuthoringApi.onDisconnect and
 * onConnectionStateChanged; the id is c_oAscAsyncAction.Disconnect in common/commonDefines.js).
 */
const connectionEvent = (disconnect: number, connected: boolean) => (_type: number, id: number) =>
  id === disconnect ? ({ type: "connected", value: connected } as const) : null;

/**
 * common/errorCodes.js `c_oAscError.ID.EditingError`: an error in the engine's frame that nobody
 * caught. Only common/apiBase.js `sendUnhandledError` sends it, for the first such error, and then
 * leaves the session (`asc_coAuthoringDisconnect`) and goes to view mode for good, without a
 * Disconnect action. Other errors that are not critical say nothing about the engine itself: after
 * most it goes on, and one the relay sent away for good (`setViewModeDisconnect`) is a case of its own.
 */
export const EDITING_ERROR = -25;

/** What every editor's engine tells the same way. */
export const coreEvents = (disconnectAction: number): Translators<CommonEventArgs, CoreEvent> => ({
  asc_onStartAction: connectionEvent(disconnectAction, false),
  asc_onEndAction: connectionEvent(disconnectAction, true),
  asc_onCoAuthoringDisconnect: () => ({ type: "ended" }),
  asc_onError: (id) => (id === EDITING_ERROR ? { type: "failed" } : null),
});

/** null where the selection has several or no text: the text engine then tells undefined, the presentation engine "". */
export const toFontSize = (told: number | string | undefined): number | null =>
  typeof told === "number" && Number.isFinite(told) ? told : null;

/** Character formatting, the fonts and the history, told the same by the text and the presentation engine. */
export const textEvents = (
  constants: AlignConstants & BaselineConstants,
): Translators<TextEventArgs, TextEvent | CoreEvent> => ({
  asc_onBold: (value) => ({ type: "bold", value: Boolean(value) }),
  asc_onItalic: (value) => ({ type: "italic", value: Boolean(value) }),
  asc_onUnderline: (value) => ({ type: "underline", value: Boolean(value) }),
  asc_onStrikeout: (value) => ({ type: "strikeout", value: Boolean(value) }),
  asc_onTextColor: (color) => ({ type: "color", value: toTextColor(color) }),
  asc_onInitEditorFonts: (fonts) => ({
    type: "fonts",
    value: uniqueSorted(fonts.map((font) => font.asc_getFontName())),
  }),
  asc_onFontSize: (value) => ({ type: "fontSize", value: toFontSize(value) }),
  asc_onFontFamily: (family) => ({ type: "fontName", value: family?.asc_getName() || null }),
  asc_onPrAlign: (value) => ({ type: "align", value: toAlign(value, constants) }),
  asc_onSetSearchCurrent: (current, total) => ({ type: "searchCurrent", current, total }),
  asc_onReplaceAll: (_total, replaced) => ({ type: "replaced", count: replaced }),
  asc_onVerticalAlign: (value) => ({ type: "baseline", value: toBaseline(value, constants) }),
  asc_onZoomChange: (percent) =>
    Number.isFinite(percent) ? { type: "zoom", value: Math.round(percent) } : null,
  asc_onCanUndo: (value) => ({ type: "canUndo", value: Boolean(value) }),
  asc_onCanRedo: (value) => ({ type: "canRedo", value: Boolean(value) }),
  asc_onCountPages: (value) => ({ type: "pages", value }),
});

/**
 * Engine events that become state. Each entry turns the arguments of one sdkjs event into an
 * EditorEvent; events not listed here are handled by the open/close flow in word.ts.
 */
export const stateEvents = (
  constants: AlignConstants & BaselineConstants,
  disconnectAction: number,
): EventTranslators => ({
  ...coreEvents(disconnectAction),
  ...textEvents(constants),
  ...commentEvents(),
  asc_onParaStyleName: (name) => ({ type: "style", value: name || null }),
  asc_onInitEditorStyles: (styles) => ({
    type: "styles",
    value: [...new Set(styles.get_MergedStyles().map((style) => style.get_Name()))],
  }),
});
