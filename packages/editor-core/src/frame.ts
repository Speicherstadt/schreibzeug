import type { EngineWindow } from "./engine-types";
import { SLIDE_SHOW_ELEMENT } from "./slide-show";

/** The editors of the engine: text documents, spreadsheets, presentations and PDFs. */
export type EditorKind = "word" | "cell" | "slide" | "pdf";

export type FrameOptions = {
  kind: EditorKind;
  /** Where engine/dist is served. */
  enginePath?: string;
  /** How long to wait for sdkjs to load, in milliseconds. */
  timeoutMs?: number;
};

export type EngineFrame = {
  window: EngineWindow;
  element: HTMLIFrameElement;
  remove: () => void;
  /** Das Dokument ist offen: Ab jetzt bekommt es den Fokus auch aus Menüs und Werkzeugleiste. */
  loaded: () => void;
  /** Ob die Seite alle ihre Skripte hat. Fehlt eins, scheitert das Öffnen oft erst später, mit einem beliebigen Fehler. */
  isComplete: () => boolean;
};

/**
 * The host page of each editor, four folders below the engine root, because sdkjs resolves its
 * files as "../../../../sdkjs/…" relative to the page (engine/frame/editor/word/main/index.html).
 */
export const framePath = (kind: EditorKind, enginePath = "/engine"): string =>
  `${enginePath.replace(/\/$/, "")}/frame/editor/${kind}/main/index.html`;

/**
 * The constructor each editor's sdk-all defines (word/api.js, cell/api.js, slide/api.js). The PDF
 * editor is part of the text-document bundle (pdf/api.js PDFEditorApi, built into word/sdk-all).
 */
const API_CONSTRUCTOR: Record<EditorKind, string> = {
  word: "asc_docs_api",
  cell: "spreadsheet_api",
  slide: "asc_docs_api",
  pdf: "PDFEditorApi",
};

const isEngineLoaded = (win: Window | null, kind: EditorKind): win is EngineWindow => {
  const candidate = win as (Partial<EngineWindow> & { Asc?: Record<string, unknown> }) | null;
  try {
    return Boolean(candidate?.Asc?.[API_CONSTRUCTOR[kind]] && candidate.AscCommon);
  } catch {
    // Ohne Antwort zeigt der Browser im Frame seine Fehlerseite; als fremde Seite lässt sie sich nicht ansehen.
    return false;
  }
};

/**
 * Was die Seite neben der Engine lädt (engine/frame/editor) und ohne das sie trotzdem startet: jQuery und die Liste
 * der Schriften. Gefragt ist deren Version, denn die Listen selbst löscht die Engine, sobald sie sie gelesen hat
 * (`checkAllFonts` in sdk-all.js).
 */
const hasPageScripts = (
  win: EngineWindow & { jQuery?: unknown; __all_fonts_js_version__?: number },
): boolean => Boolean(win.jQuery && win.__all_fonts_js_version__);

type FocusableWindow = Pick<Window, "addEventListener" | "focus"> & {
  document: Pick<Document, "hasFocus" | "activeElement" | "body">;
};

/** Ob in die laufende Vorführung gedrückt wurde; `instanceof` griffe für Elemente im Frame nicht. */
const isInSlideShow = ({ target }: Event) =>
  Boolean((target as Partial<Element> | null)?.closest?.(`#${SLIDE_SHOW_ELEMENT}`));

/**
 * Gives the engine keyboard focus when someone presses the mouse in its frame. The engine cancels
 * mousedown on its canvas, so the browser leaves focus where it was, e.g. on a toolbar button of the
 * app, and typed keys never reach the document. Focusing the engine's hidden input fires the
 * document "focus" event sdkjs listens for (common/text_input2.js), which turns key events back on.
 * It is checked again when the main button is released: a click into the presentation's notes leaves the
 * focus on the page's body (slide/Drawing/HtmlPage.js, the notes pane's own mouse handling).
 * A finger is left to the engine in its mobile mode (`leaveTouch`, paint-loop.ts mobileConfig): it
 * opens the keyboard itself after a tap, and a focus at pointerdown let Safari on iOS show the
 * keyboard and close it again at once.
 * In einer Vorführung genügt das Fenster des Frames, damit die Tasten ankommen (slide-show.ts); das
 * Eingabefeld öffnete auf dem Tablet die Bildschirmtastatur (#395).
 */
export const keepFocusOnClick = (
  win: FocusableWindow,
  input: () => HTMLElement,
  leaveTouch = false,
): void => {
  const refocus = (event: PointerEvent) => {
    if (leaveTouch && event.pointerType === "touch") return;
    if (isInSlideShow(event)) return win.focus();
    const { document } = win;
    // Nothing in the frame holds the keys; an element of the engine that does keeps them.
    if (!document.hasFocus() || document.activeElement === document.body) input().focus();
  };
  win.addEventListener("pointerdown", refocus, true);
  // Only for the main button: a right click opens the app's context menu, which keeps the focus.
  // Beim Loslassen nur, wenn der Frame den Fokus noch hat: Hat die Seite ihn seit dem Drücken
  // genommen, etwa der Dialog „Filter“, den der Filterknopf schon beim Drücken öffnet
  // (cell/view/EventsController.js _onMouseDown → autoFiltersClick → asc_onSetAFDialog), bleibt er
  // dort (#214).
  win.addEventListener(
    "pointerup",
    (event: PointerEvent) => event.button === 0 && win.document.hasFocus() && refocus(event),
    true,
  );
};

/**
 * Lässt den Fokus dort, wohin er geht, wenn der Frame ihn von der Seite bekommt. Firefox meldet
 * dann zuerst einen Fokus auf dem Dokument des Frames selbst; Chromium und WebKit melden ihn, wie
 * der HTML-Standard (focus update steps), nur am Fenster. sdkjs hält das Dokument für ein Element
 * ohne Eingabe und holt den Fokus auf sein eigenes Eingabefeld, in Firefox per setTimeout, also
 * nach dem Element, das ihn eigentlich bekam, etwa dem Namensfeld der Tabelle
 * (common/text_input2.js, InitBrowserInputContext, AscBrowser.isMozilla; #210). Der Fokus auf
 * dem Dokument kommt deshalb nicht bis zu sdkjs; der auf einem Element im Frame schon.
 */
export const keepFocusOnFrameFocus = (win: Pick<Window, "addEventListener"> & { document: object }): void =>
  win.addEventListener(
    "focus",
    (event) => {
      if (event.target === win.document) event.stopImmediatePropagation();
    },
    true,
  );

const DIALOG = "dialog:modal";
/** Ein Feld oder ein offenes Menü, das der Fokus im Frame schlösse; ein Knopf hält ihn nicht fest. */
const IN_USE = `${DIALOG}, :is(input, textarea, select, [contenteditable]):focus, [role="menu"]`;

type Page = Pick<Document, "querySelector" | "hasFocus" | "defaultView">;

/** In Kontexts Frame (docs/internals/kontext-internals.md) tippt die Person vielleicht auf dessen Seite (#522). */
const isHostPageInUse = (page: Page): boolean =>
  page.defaultView !== null && page.defaultView.parent !== page.defaultView && !page.hasFocus();

/**
 * Lässt den Fokus in einem modalen Dialog über dem Frame. Die Engine holt ihn mit `element.focus()` auf ihr
 * Eingabefeld, am Ende des Ladens (common/text_input2.js, InitBrowserInputContext, „send focus“) und
 * immer, wenn sie wieder Tasten will (setInterfaceEnableKeyEvents). Der Dialog macht die Seite dahinter
 * unbedienbar, das Dokument im Frame aber nicht: Es bekäme die Tasten ungesehen (#437). Der Aufruf bleibt
 * deshalb solange ohne Wirkung; ist der Dialog zu, gibt die App den Fokus zurück (useReturnFocus).
 * `win.focus()` hält das nicht auf; die App ruft es nur aus Menüs und für die Bildschirmpräsentation.
 * Solange das Dokument lädt, bleibt der Fokus auch dort, wo ihn sonst jemand benutzt: Der Dateiname würde mitten
 * im Wort gespeichert, der Rest landete im Dokument (#475).
 */
export const leaveFocusInUse = (
  win: { HTMLElement: { prototype: HTMLElement } },
  page: Page,
  isLoading: () => boolean,
): void => {
  const { prototype } = win.HTMLElement;
  const { focus } = prototype;
  prototype.focus = function (options) {
    const isInUse = isLoading()
      ? page.querySelector(IN_USE) !== null || isHostPageInUse(page)
      : page.querySelector(DIALOG) !== null;
    if (!isInUse) focus.call(this, options);
  };
};

/** Beides für den Frame eines Editors: der Fokus bei einem Klick und beim Wechsel in den Frame. */
export const keepEngineFocus = (win: FocusableWindow, input: () => HTMLElement, leaveTouch = false): void => {
  keepFocusOnClick(win, input, leaveTouch);
  keepFocusOnFrameFocus(win);
};

/**
 * Loads the engine in a same-origin iframe. The iframe keeps the engine's globals (Asc, AscCommon,
 * AscFonts, …) out of the app and gives every open document its own engine instance.
 */
export const mountEngineFrame = (container: HTMLElement, options: FrameOptions): Promise<EngineFrame> => {
  const element = container.ownerDocument.createElement("iframe");
  element.src = framePath(options.kind, options.enginePath);
  element.title = "Editor";
  element.setAttribute("data-testid", "engine-frame");
  // The engine's copy, cut and paste menu entries use the async clipboard (common/clipboard_base.js).
  element.allow = "clipboard-read; clipboard-write";
  element.style.cssText = "border:0;width:100%;height:100%;display:block";

  const remove = () => element.remove();

  return new Promise<EngineFrame>((resolve, reject) => {
    const timer = setTimeout(() => {
      remove();
      reject(new Error("The editor engine did not load in time."));
    }, options.timeoutMs ?? 30_000);

    element.addEventListener("load", () => {
      clearTimeout(timer);
      const win = element.contentWindow;
      if (isEngineLoaded(win, options.kind)) {
        const state = { isLoading: true };
        const loaded = () => {
          state.isLoading = false;
        };
        leaveFocusInUse(win, element.ownerDocument, () => state.isLoading);
        resolve({ window: win, element, remove, loaded, isComplete: () => hasPageScripts(win) });
      } else {
        remove();
        reject(new Error("The editor engine is missing. Run `bun run engine:prepare`."));
      }
    });
    container.append(element);
  });
};
