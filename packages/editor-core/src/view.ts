import { cutAfterWrite, replacing } from "./cut-after-write";
import type { ClipboardBase, ClipboardWindow, ContextMenuArgs, CutApi, ViewApi } from "./engine-types";
import { createStore } from "./store";

/** What the clipboard commands do; the engine names them the same in every editor. */
export type ClipboardAction = "copy" | "cut" | "paste";

/** Zoom and the clipboard: the commands of the "Bearbeiten" and "Ansicht" menus. */
export type ViewCommands = {
  /**
   * Copies, cuts or pastes as a menu entry does (common/clipboard_base.js Button_Copy, Button_Cut,
   * Button_Paste). False when the browser refused: without a key press it may not touch the
   * clipboard, and the person has to use the keys (web-apps shows the same hint then). A promise when
   * the browser answers later. When the browser refuses to paste, `ownCopy` pastes what was last copied
   * in this editor.
   */
  clipboard: (action: ClipboardAction, options?: { ownCopy?: boolean }) => boolean | Promise<boolean>;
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

export const clampZoom = (percent: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(percent)));

/**
 * Firefox und Safari schreiben mit `navigator.clipboard`, kennen aber den Namen `clipboard-write` nicht und lehnen die
 * Frage danach ab. Die Engine hält das für ein Verbot (common/clipboard_base.js Check_Copy_New) und nimmt
 * `execCommand`; davor setzt sie ihr Eingabefeld in den Fokus (Button_Copy). In Firefox kam so aus der Formelzeile
 * die ganze Zelle statt der Markierung, in WebKit gar nichts. Beantwortet der Browser die Frage, gilt seine Antwort,
 * und ohne `ClipboardItem` (Firefox vor 127) bleibt `execCommand` der einzige Weg.
 */
const withAsyncCopy = (win: ClipboardWindow) => {
  const isUnknown = createStore(false);
  win.navigator.permissions
    ?.query({ name: "clipboard-write" as PermissionName })
    .catch(() => isUnknown.set(() => "ClipboardItem" in win));
  return <T>(action: () => T): T => {
    const engine = win.AscCommon.g_clipboardBase;
    // Danach wieder wie vorher: Strg+C bekommt vom Browser selbst ein Ereignis und braucht den Umweg nicht.
    return isUnknown.get() && engine ? replacing(engine, "canUseNewCopy", true, action) : action();
  };
};

/** `c_oAscClipboardDataFormat` (common/clipboard_base.js): Text und das Format der Engine selbst. */
const TEXT = 1;
const INTERNAL = 4;

/**
 * Ob `Button_Paste` aus der letzten Kopie etwas einfügt. Text braucht im PDF ein offenes Feld. Ohne Text sind es
 * Bilder, Formen oder leere Zellen: Dann ist das Format der Engine gefüllt und noch ein Eintrag, meist HTML. War beim
 * Kopieren nichts markiert, ist einer davon leer. Einen Eintrag für Text gibt es dabei immer, nur nicht bei Seiten
 * eines PDFs, die sich hier nicht einfügen lassen, und bei einer Form in der Tabelle, in der nichts markiert ist.
 */
const hasOwnCopy = (copy: ClipboardBase["LastCopyBinary"], canTakeText: () => boolean): boolean => {
  const text = copy?.find(({ type }) => type === TEXT);
  if (text?.data) return canTakeText();
  const internal = copy?.find(({ type }) => type === INTERNAL);
  return Boolean(text && internal?.data && copy?.some((entry) => entry !== internal && entry.data));
};

/**
 * Lehnt der Browser das Einfügen ab, nimmt die Engine ihre eigene letzte Kopie und antwortet trotzdem mit false
 * (common/clipboard_base.js Button_Paste). Inzwischen kann in der Zwischenablage etwas anderes stehen, und wer dem
 * Hinweis auf Strg+V folgt, hätte den Inhalt doppelt. Deshalb sieht sie diese Kopie hier nicht. Mit `ownCopy` fügt
 * sie sie ein, und das gilt als angenommen: Ohne Tastatur ist es der einzige Weg.
 */
const pasteWith = (
  win: ClipboardWindow,
  paste: () => boolean | undefined,
  ownCopy: boolean,
  canTakeText: () => boolean,
) => {
  const engine = win.AscCommon.g_clipboardBase;
  if (!engine) return paste();
  if (!ownCopy) return replacing(engine, "LastCopyBinary", null, paste);
  const isPasted = hasOwnCopy(engine.LastCopyBinary, canTakeText);
  const isAccepted = paste();
  return isAccepted === false ? isPasted : isAccepted;
};

/**
 * Führt eine Aktion der Zwischenablage aus, wie die Engine sie im jeweiligen Editor nennt. Paste may read the
 * clipboard asynchronously and returns undefined then; only an explicit false means refused.
 * Vorher bekommt der Frame den Fokus: Nach einem Klick ins Menü liegt er auf der Seite, der Browser lässt nur das
 * Dokument mit Fokus in die Zwischenablage schreiben (W3C Clipboard API, 11.2). Zurück zur Eingabe der Engine
 * bringt ihn die Oberfläche, wenn das Menü zugeht. Lehnt der Browser trotzdem ab: cut-after-write.ts.
 */
export const clipboardOf = (
  win: ClipboardWindow,
  actions: Record<ClipboardAction, () => boolean | undefined>,
  api: CutApi,
  canTakeText: () => boolean = () => true,
): ViewCommands["clipboard"] => {
  const run = withAsyncCopy(win);
  return (action, { ownCopy = false } = {}) => {
    win.focus();
    const start =
      action === "paste" ? () => pasteWith(win, actions.paste, ownCopy, canTakeText) : actions[action];
    return cutAfterWrite(win, api, () => run(start));
  };
};

/**
 * word/api.js and slide/api.js `Copy`, `Cut`, `Paste` and the zoom functions. `canTakeText`: whether plain text
 * has a place to go when it is pasted.
 */
export const createViewCommands = (
  api: ViewApi,
  win: ClipboardWindow,
  canTakeText?: () => boolean,
): ViewCommands => ({
  clipboard: clipboardOf(
    win,
    { copy: () => api.Copy(), cut: () => api.Cut(), paste: () => api.Paste() },
    api,
    canTakeText,
  ),
  zoomIn: () => api.zoomIn(),
  zoomOut: () => api.zoomOut(),
  setZoom: (percent) => api.zoom(clampZoom(percent)),
  fitWidth: () => api.zoomFitToWidth(),
  fitPage: () => api.zoomFitToPage(),
});

/** Where someone right-clicked, in the coordinates of the engine frame's window. */
export type ContextMenuRequest = {
  x: number;
  y: number;
  area: ContextMenuArea;
  /** Im PDF die Seite unter dem Klick: ihr Eintrag, denn ihre Nummer kann sich ändern, solange das Menü offen ist. */
  page?: object | undefined;
};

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
 * Ruft `open` bei Umschalt+F10 und Menütaste, für Editoren, deren Engine die Tasten nicht oder ohne
 * brauchbaren Punkt meldet (cell/view/EventsController.js, pdf/src/document.js). In Text und Präsentation
 * öffnet sie das Menü selbst am Cursor oder am gewählten Objekt. Die Textfelder `others` des Frames gehören
 * nicht zum Dokument und behalten die Tasten. Wartet noch Getipptes (`isWaiting`), wartet die Taste mit und kommt danach
 * wieder hierher (held-input.ts): Ein Enter davor versetzt die Auswahl noch.
 */
export const onContextMenuKey = (
  win: Pick<Window, "addEventListener">,
  open: () => void,
  others: readonly string[] = [],
  isWaiting: () => boolean = () => false,
): void =>
  win.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== (event.shiftKey ? "F10" : "ContextMenu")) return;
      if (others.includes((event.target as Element | null)?.id ?? "") || isWaiting()) return;
      event.preventDefault();
      event.stopPropagation();
      open();
    },
    true,
  );

/**
 * Keys the engine leaves to its UI (word/Editor/Shortcuts.js OpenFindDialog, OpenFindAndReplaceMenu,
 * PrintPreviewAndPrint): Strg+F searches, Strg+H replaces, Strg+P prints.
 */
export type AppShortcut = "find" | "replace" | "print" | "save" | "nextRegion" | "previousRegion";

/** Strg+S saves through the app: the engine's own save (asc_Save) talks to the Document Server. */
const SHORTCUT_KEYS: Record<string, AppShortcut> = { f: "find", h: "replace", p: "print", s: "save" };

/** The shortcut a key press stands for, if any; Cmd on a Mac counts as Strg. */
export const shortcutOf = (event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): AppShortcut | null => {
  // F6 and Umschalt+F6 move between the document, the menus and the toolbar, as in Word and
  // LibreOffice: the way out of the document, where Tab is a tab or the next cell.
  if (event.key === "F6" && !(event.ctrlKey || event.metaKey || event.altKey))
    return event.shiftKey ? "previousRegion" : "nextRegion";
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return null;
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

/**
 * Hands the shortcuts pressed in the engine's frame to listeners, before the engine and the browser
 * see the key.
 */
export const followShortcuts = (win: Window) => {
  const listeners = createListeners<AppShortcut>();
  const onKey = (event: KeyboardEvent) => {
    const shortcut = shortcutOf(event);
    if (!shortcut) return;
    event.preventDefault();
    event.stopPropagation();
    listeners.emit(shortcut);
  };
  win.addEventListener("keydown", onKey, true);
  return { add: listeners.add, stop: () => win.removeEventListener("keydown", onKey, true) };
};
