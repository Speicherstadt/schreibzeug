import type { ContextMenuArgs, ViewApi } from "./engine-types";

/** What the clipboard commands do; the engine names them the same in every editor. */
export type ClipboardAction = "copy" | "cut" | "paste";

/** Zoom and the clipboard: the commands of the "Bearbeiten" and "Ansicht" menus. */
export type ViewCommands = {
  /**
   * Copies, cuts or pastes as a menu entry does (common/clipboard_base.js Button_Copy, Button_Cut,
   * Button_Paste). False when the browser refused: without a key press it may not touch the
   * clipboard, and the person has to use the keys (web-apps shows the same hint then).
   */
  clipboard: (action: ClipboardAction) => boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  /** Percent, clamped to what the toolbar offers. */
  setZoom: (percent: number) => void;
  /** Fits the page to the width or the whole page into view; null where there is no page (sheets). */
  fitWidth: (() => void) | null;
  fitPage: (() => void) | null;
};

export const MIN_ZOOM = 25;
export const MAX_ZOOM = 500;

/** The zoom inside the range the engine takes, not yet rounded; a number that is none counts as 100 %. */
export const limitZoom = (percent: number): number =>
  Number.isFinite(percent) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, percent)) : 100;

export const clampZoom = (percent: number): number => Math.round(limitZoom(percent));

/**
 * word/api.js and slide/api.js `Copy`, `Cut`, `Paste` and the zoom functions. Paste may read the
 * clipboard asynchronously and returns undefined then; only an explicit false means refused.
 */
export const createViewCommands = (api: ViewApi): ViewCommands => ({
  clipboard: (action) => {
    const done = action === "copy" ? api.Copy() : action === "cut" ? api.Cut() : api.Paste();
    return done !== false;
  },
  zoomIn: () => api.zoomIn(),
  zoomOut: () => api.zoomOut(),
  setZoom: (percent) => api.zoom(clampZoom(percent)),
  fitWidth: () => api.zoomFitToWidth(),
  fitPage: () => api.zoomFitToPage(),
});

/** Where someone right-clicked, in the coordinates of the engine frame's window. */
export type ContextMenuRequest = { x: number; y: number; area: ContextMenuArea };

/** Where the click was: the document, a header or footer (text), the slide list (presentation). */
export type ContextMenuArea = "body" | "headerFooter" | "thumbnails";

export type ContextMenuListener = (request: ContextMenuRequest) => void;

/**
 * Turns the engine's right click (word/api.js and slide/api.js sync_ContextMenuCallback,
 * `asc_onContextMenu` with a CContextMenuData) into a request for our own menu. The engine gives
 * the point relative to its view element, as web-apps places its menu there (documenteditor
 * DocumentHolder.js showPopupMenu); we add the element's place in the frame.
 */
export const toContextMenuRequest = (
  data: ContextMenuArgs,
  view: { getBoundingClientRect(): { left: number; top: number } } | null,
  areas: Partial<Record<Exclude<ContextMenuArea, "body">, number>>,
): ContextMenuRequest => {
  const origin = view?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const type = data.get_Type();
  const area = (Object.keys(areas) as Array<keyof typeof areas>).find((name) => areas[name] === type);
  return { x: origin.left + data.get_X(), y: origin.top + data.get_Y(), area: area ?? "body" };
};

/** The engine's right click as a request for our menu, for the editors that send CContextMenuData. */
export const contextMenuSource = (
  api: { asc_registerCallback(name: "asc_onContextMenu", callback: (data: ContextMenuArgs) => void): void },
  view: () => { getBoundingClientRect(): { left: number; top: number } } | null,
  areas: Partial<Record<Exclude<ContextMenuArea, "body">, number>>,
) => {
  const listeners = createListeners<ContextMenuRequest>();
  api.asc_registerCallback("asc_onContextMenu", (data) =>
    listeners.emit(toContextMenuRequest(data, view(), areas)),
  );
  return listeners.add;
};

/**
 * Keys the engine leaves to its UI (word/Editor/Shortcuts.js OpenFindDialog, OpenFindAndReplaceMenu,
 * PrintPreviewAndPrint): Strg+F searches, Strg+H replaces, Strg+P prints.
 */
export type AppShortcut =
  | "find"
  | "replace"
  | "print"
  | "save"
  | "nextRegion"
  | "previousRegion"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset";

/** Strg+S saves through the app: the engine's own save (asc_Save) talks to the Document Server. */
const SHORTCUT_KEYS: Record<string, AppShortcut> = { f: "find", h: "replace", p: "print", s: "save" };

/**
 * Strg +, Strg - and Strg 0 as in Word and the browsers. The character comes first, as the plus and
 * the minus sit elsewhere on other layouts (German: "+" on BracketRight, "-" on Slash); the key's
 * place (`code`) only counts for the number pad and the zero, where the character may be a "="
 * (German Strg+Umschalt+0) or a letter. The place of the minus and the plus of the main block says
 * nothing: on a German layout it is "ß" and "´".
 */
const ZOOM_CODES: Record<string, AppShortcut> = {
  NumpadAdd: "zoomIn",
  Digit0: "zoomReset",
  Numpad0: "zoomReset",
};
const ZOOM_CHARACTERS: Record<string, AppShortcut> = {
  "+": "zoomIn",
  "-": "zoomOut",
  "=": "zoomIn",
  "0": "zoomReset",
};

/**
 * With Umschalt only what no engine binding uses: "+" (Strg++ is Strg+Umschalt+= on a US layout) and
 * the zero. Strg+Umschalt+- is Word's protected hyphen (word/Editor/Shortcuts.js NonBreakingHyphen)
 * and Strg+Umschalt+= and Strg+Umschalt+- insert and delete cells in the sheet (cell/model/Shortcuts.js).
 */
const shiftedZoom = (event: { key: string; code?: string }): AppShortcut | undefined =>
  event.key === "+" ? "zoomIn" : ZOOM_CODES[event.code ?? ""] === "zoomReset" ? "zoomReset" : undefined;

/**
 * Whether the spreadsheet's engine keeps this shortcut: it zooms with Strg+0 and Strg+- itself and
 * uses Strg+Umschalt+= and Strg+Umschalt+- to insert and delete cells (cell/model/Shortcuts.js:
 * Zoom100, ZoomOut, OpenInsertCellsWindow, OpenDeleteCellsWindow). Only Strg+= without Shift stays ours.
 */
export const engineOwnsInSheet = (shortcut: AppShortcut, shift: boolean): boolean =>
  shortcut === "zoomReset"
    ? !shift // Strg+Umschalt+0 (Strg+= on a German layout) is bound only with Cmd on a Mac (Shortcuts.js)
    : shortcut.startsWith("zoom") && !(shortcut === "zoomIn" && !shift);

/**
 * The shortcut a key press stands for, if any; Cmd on a Mac counts as Strg. `numMinusZooms` says
 * whether Strg+Num- is ours: false where the engine binds it (Word's en dash), true elsewhere.
 */
export const shortcutOf = (
  event: {
    key: string;
    code?: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  numMinusZooms = false,
): AppShortcut | null => {
  // F6 and Umschalt+F6 move between the document, the menus and the toolbar, as in Word and
  // LibreOffice: the way out of the document, where Tab is a tab or the next cell.
  if (event.key === "F6" && !(event.ctrlKey || event.metaKey || event.altKey))
    return event.shiftKey ? "previousRegion" : "nextRegion";
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  // Strg+Num- is Word's en dash (word/Editor/Shortcuts.js EnDash, keyCodes.NumpadMinus) and the
  // sheet zooms out with it itself; slides and PDFs have no binding, so there it is ours.
  if (event.code === "NumpadSubtract") return numMinusZooms ? "zoomOut" : null;
  const zoom = event.shiftKey
    ? shiftedZoom(event)
    : (ZOOM_CODES[event.code ?? ""] ?? ZOOM_CHARACTERS[event.key]);
  if (zoom) return zoom;
  if (event.shiftKey) return null;
  return SHORTCUT_KEYS[event.key.toLowerCase()] ?? null;
};

/** A small list of listeners, for engine events that are things to do rather than state. */
export const createListeners = <T>() => {
  const listeners = new Set<(value: T) => void>();
  return {
    add: (listener: (value: T) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (value: T) => {
      for (const listener of listeners) listener(value);
    },
  };
};
