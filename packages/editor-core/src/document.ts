import { retryBlockedUndo } from "./blocked-undo";
import { followModified, type OpenInput, type Position, readWithText, withOpenInput } from "./cell-saving";
import type { CollabChannel } from "./collab";
import {
  type ApplyPdfChanges,
  type Convert,
  type Converted,
  type FontFile,
  type MediaFiles,
  type OfficeFormat,
  OPEN_DOCUMENT_FORMAT,
  type OpenDocumentFormat,
  type RenderPdf,
  type WritePdfA,
} from "./converter";
import { type CoreEvent, type CoreState, isCoreEvent, reduceCore } from "./core-state";
import { CSV_DELIMITER_CODES, type CsvDelimiter, detectDelimiter, encodeCsv } from "./csv";
import { colorOf } from "./cursor-labels";
import { takeOverInput } from "./engine-errors";
import type { EngineTexts } from "./engine-texts";
import type { CommonEventArgs, DocumentUrls, EngineApiBase, EngineWindow, FontStream } from "./engine-types";
import { coreEvents, type Translators } from "./events";
import { type EditorKind, keepEngineFocus } from "./frame";
import { createFrameSocketIO } from "./frame-socket";
import { valueIfGranted } from "./lock-answer";
import {
  addImage,
  createMediaUrls,
  type ExpectReply,
  type ImageStore,
  readFile,
  themePictures,
  type WithMedia,
  withMediaOf,
} from "./media";
import { forgetCutChanges } from "./own-changes";
import { participantEvents } from "./participants";
import { type MissingImage, providePlaceholder, takePastedImages } from "./pasted-images";
import { type Pasting, trackPasting } from "./pasting";
import type { ResizeOptions } from "./pdf-zoom";
import { builtInFonts, fontsForPdf, namePicturesInCommands } from "./print";
import { followScreenReader, labelEngineInput } from "./screen-reader";
import { copyAfterSending, type EarlyCopy, sendBeforeSave } from "./send-pending";
import { heldIndex, type LogPosition, type SessionProgress } from "./session-progress";
import { endSilentFontRequests } from "./silent-fonts";
import { createStore, type Store, waitFor } from "./store";
import { type AppShortcut, createListeners, followShortcuts } from "./view";

export type DocumentUser = { id: string; name: string };

export type OpenOptions = {
  /** The file: an Office file (.docx, .xlsx, .pptx) or a PDF. */
  bytes: Uint8Array;
  title: string;
  user: DocumentUser;
  /** Turns the file into the engine's binary format and back (converter.ts). */
  convert: Convert;
  /** Turns the engine's print commands into a PDF; without it the document has no PDF. */
  renderPdf?: RenderPdf;
  /** Writes the PDF editor's changes into the PDF (converter.ts); needed to save a PDF. */
  applyPdfChanges?: ApplyPdfChanges;
  /** Draws a PDF anew as PDF/A (converter.ts); a PDF has no PDF/A without it. */
  writePdfA?: WritePdfA;
  lang?: string;
  /**
   * The texts the engine and editor-core show, in the interface's language (engine-texts.ts);
   * the engine's English without them.
   */
  texts?: EngineTexts;
  /** The file is a CSV, not an .xlsx: it is read and saved as one (csv.ts). Spreadsheets only. */
  csv?: boolean;
  /**
   * The file is the editor's OpenDocument format (.odt, .ods, .odp), not its Office format: x2t
   * reads it and writes it back as one, so the file keeps its format.
   */
  openDocument?: boolean;
  /** Red underlines for misspelled words (spelling.ts); on unless switched off. */
  spellCheck?: boolean;
  /** The engine reads the document out to a screen reader (screen-reader.ts); off unless asked. */
  screenReader?: boolean;
  /**
   * A phone's screen: the presentation's slide list goes under the slide and its notes start
   * hidden, as in web-apps' mobile editor (presentationeditor/mobile Main.jsx).
   */
  phone?: boolean;
  /** "view" opens the document read-only: for someone it is shared with to look at. */
  mode?: "edit" | "view";
  /** How long to wait until the document is shown, in milliseconds. */
  timeoutMs?: number;
  /**
   * Edit together with others: the relay session (collab.ts joinSession) and the id every
   * participant uses for this document. `bytes` must be the session's base version.
   */
  collaboration?: { channel: CollabChannel; documentId: string };
  /** Says in the app's words why the server did not answer with an image (media.ts). */
  expectReply?: ExpectReply;
  /** Where inserted images are kept; without it the document offers no insertImage. */
  images?: ImageStore;
  /**
   * The file already on its way to the engine's format (convertForEngine), started before the
   * engine's frame was loaded; without it the file is converted once the frame is there.
   */
  converted?: Promise<Converted>;
};

/**
 * An Office file made from the document, and how many of the session's changes it holds. In a
 * shared session, `session` says which (the version it started at, the relay's key and how often its
 * log had been cut) for the upload to tell the relay (files-api SESSION_SAVE_HEADER).
 */
export type SavedDocument = {
  bytes: Uint8Array;
  seen: number;
  session?: { baseVersion: number; index: number; key: string; cuts: number; member?: string | undefined };
  /** Where the log stood, if the copy also holds changes the engine had not sent yet. */
  unsentAt?: LogPosition | undefined;
  /** Der letzte Schritt im Verlauf der Engine, den die Kopie hat, und wie viele Änderungen davon. */
  step?: Step | undefined;
  /** Was die Kopie bei offener Zelle hat (cell-saving.ts). */
  position?: Position | undefined;
};

/** What every open document offers, whatever the editor. */
export type OpenedDocument<S extends CoreState> = {
  store: Store<S>;
  /**
   * The document as an Office file: the engine's binary, converted in the browser. With what is typed
   * into an open cell, except when it saves on its own (`auto`).
   */
  save: (options?: { auto?: boolean }) => Promise<SavedDocument>;
  /** The copy from `save` is stored: "modified" turns false until the next change. */
  markSaved: (saved: SavedDocument) => void;
  /**
   * Ob die Kopie aus `save` ankam, weiß niemand. Nimmt ein Rückgängig zurück, was die Engine noch nicht
   * gesendet hatte, bleibt das Dokument deshalb „geändert“: Die neueste Version enthält es vielleicht.
   */
  markMaybeSaved: (saved: SavedDocument) => void;
  resize: (options?: ResizeOptions) => void;
  /** Jemand will gehen: Ein Speichern wartet nicht mehr lange auf eben Eingegebenes. */
  leave: () => void;
  /** Sie bleibt doch: Ein Speichern wartet wieder so lange wie sonst. */
  stay: () => void;
  close: () => void;
  /**
   * The document in another format, e.g. a spreadsheet as CSV (the active sheet's values, with ";"
   * as German Excel writes them).
   */
  exportAs: (format: "csv") => Promise<Uint8Array>;
  /**
   * The document as a PDF, as it would print, or as PDF/A for archiving; null where the editor
   * cannot make one.
   */
  exportPdf: ((pdfa?: boolean) => Promise<Uint8Array>) | null;
  /**
   * Strg+F, Strg+H or Strg+P in the document. The engine leaves them to its UI (web-apps opens its
   * search panel or print preview); here they go to the listener instead of the browser.
   */
  onShortcut: (listener: (shortcut: AppShortcut) => void) => () => void;
  /** Puts an image (PNG, JPEG, GIF, BMP) in at the cursor; null without an image store. */
  insertImage: ((bytes: Uint8Array) => Promise<void>) | null;
  /** Tells which images of pasted or dropped content did not get into the document (pasted-images.ts). */
  onImagesMissing: (listener: (missing: MissingImage[]) => void) => () => void;
  /**
   * Runs a script against the engine's builder API as one step of the history (agent.ts), and
   * resolves with what it returned; for jobs an assistant gives the open document.
   */
  runBuilder: (script: string) => Promise<unknown>;
  /** The screen reader support on or off (screen-reader.ts); the store's `screenReader` follows. */
  setScreenReader: (on: boolean) => void;
  /** Puts the keyboard into the document, at its cursor (the engine's input). */
  focus: () => void;
};

/** The formats the editors open: the Office formats and PDF. */
export type DocumentFormat = OfficeFormat | "pdf";

/** The format of the file itself: the editor's, or a CSV with its delimiter (csv.ts). */
type FileFormat =
  | { format: DocumentFormat | OpenDocumentFormat }
  | { format: "csv"; delimiter: CsvDelimiter };

/**
 * The file in the engine's format. x2t reads a CSV into an .xlsx only (to the engine's binary it
 * stops with error 89), so a CSV takes that step first. A PDF needs none: the PDF editor reads the
 * file itself (pdf/api.js openDocument → DocumentRenderer.open).
 */
const toBinary = async (
  options: Pick<OpenOptions, "bytes" | "convert">,
  file: FileFormat,
): Promise<Converted> => {
  if (file.format === "pdf") return { bytes: options.bytes, media: {} };
  if (file.format !== "csv") return options.convert(options.bytes, file.format, "bin");
  const delimiter = CSV_DELIMITER_CODES[file.delimiter];
  const workbook = await options.convert(options.bytes, "csv", "xlsx", undefined, delimiter);
  return options.convert(workbook.bytes, "xlsx", "bin");
};

/** The format each editor opens. */
export const EDITOR_FORMAT: Record<EditorKind, DocumentFormat> = {
  word: "docx",
  cell: "xlsx",
  slide: "pptx",
  pdf: "pdf",
};

/**
 * Turns the file into the engine's format without the engine: x2t loads, compiles and converts in
 * its worker while the frame is still loading sdkjs, instead of after it. Hand the result to the
 * editor's open function as `converted`.
 */
export const convertForEngine = (
  options: Pick<OpenOptions, "bytes" | "convert" | "csv" | "openDocument">,
  kind: EditorKind,
): Promise<Converted> => toBinary(options, fileFormatOf(options, EDITOR_FORMAT[kind]));

/** What the file is, as it is read and saved: the editor's format, a CSV, or OpenDocument. */
const fileFormatOf = (
  options: Pick<OpenOptions, "bytes" | "csv" | "openDocument">,
  format: DocumentFormat,
): FileFormat => {
  if (options.csv) return { format: "csv", delimiter: detectDelimiter(options.bytes) };
  if (options.openDocument && format !== "pdf") return { format: OPEN_DOCUMENT_FORMAT[format] };
  return { format };
};

/** The sheet as a CSV file, written here rather than by x2t (csv.ts says why). */
const csvOf = <Api>(api: Api, sheetText: ((api: Api) => string[][]) | undefined, delimiter: CsvDelimiter) => {
  if (!sheetText) throw new Error("Only a spreadsheet can be saved as CSV.");
  return encodeCsv(sheetText(api), delimiter);
};

/** Wie das Dokument geöffnet wurde, für das, was ein Editor beim Anzeigen einstellt. */
const openedAs = ({ collaboration, mode, spellCheck, phone }: OpenOptions) => ({
  shared: Boolean(collaboration),
  spellCheck: spellCheck !== false && mode !== "view",
  phone: phone === true,
});
type OpenedAs = ReturnType<typeof openedAs> & {
  /** Ob gerade Getipptes wartet, das noch nicht im Dokument steht (held-input.ts). */
  onHeld: (isHeld: boolean) => void;
  /** Seit wann jemand gehen will (OpenedDocument `leave`). */
  leavingSince: () => number | undefined;
};

/** What one editor's engine needs on top of the shared opening flow. */
export type EditorBinding<
  W extends EngineWindow,
  Events extends CommonEventArgs,
  Api extends EngineApiBase<Events>,
  S extends CoreState,
  E extends { type: string },
  Parts,
> = {
  /** The format of the files this editor opens. */
  format: DocumentFormat;
  /** The editor's API object, created in the frame (word/api.js, cell/api.js, slide/api.js). */
  createApi: (win: W, options: OpenOptions) => Api;
  initialState: S;
  /** The editor's own events; the shared ones go through reduceCore. */
  reduce: (state: S, event: E) => S;
  /** Engine events that become the editor's own events. */
  events: (win: W, api: Api) => Translators<Events, E | CoreEvent>;
  /** Callbacks and commands of this editor: its part of the opened document. */
  setup: (context: KindContext<W, Api, S, E>) => Parts;
  /** What the editor sets once the document is shown (spell check, zoom, …). */
  contentReady: (api: Api, win: W, opened: OpenedAs) => void;
  resize: (api: Api, options?: ResizeOptions) => void;
  /** Where typing goes on when it is not the engine's hidden input: the sheet's formula bar. */
  typingIn?: (api: Api, win: W) => HTMLElement | null;
  /** Marks the current state as saved in the engine, where the editor can. */
  markUnchanged: (api: Api) => void;
  /**
   * Schließt ab, was gerade getippt wird und noch nicht im Dokument steht, wie das Verlassen des
   * Felds: eine Zelle (cell.ts), ein Feld im PDF (pdf.ts). Text und Präsentation nehmen jede Taste
   * sofort auf; was dort wartet, verfällt beim Ausfall (held-input.ts).
   */
  endInput?: (api: Api) => void;
  /**
   * Ob die Engine das offene Feld verlässt, sobald die Verbindung weg ist, ohne es zu übernehmen: So der
   * PDF-Editor (pdf/src/document.js onUpdateRestrictions). Dann nimmt es `endInput` vorher auf, denn
   * gemeldet wird es, bevor sie jede Eingabe sperrt (common/apiBase.js sync_StartAction). Eine Zelle
   * bleibt offen, und nach der Rückkehr geht es darin weiter.
   */
  leavesInputWhenLost?: boolean;
  /** Wartet vor jeder Kopie auf Eingegebenes, das die Engine noch nicht eingetragen hat (pdf-typing.ts). */
  inputArrived?: (
    win: W,
    api: Api,
    options: OpenOptions,
    leavingSince: () => number | undefined,
  ) => Promise<void>;
  /** Every page as drawing commands for a PDF, where the editor can (print.ts). */
  printCommands?: (api: Api) => Uint8Array;
  /** The values the sheet shows, row by row, for a CSV file; spreadsheets only (cell.ts). */
  sheetText?: (api: Api) => string[][];
  /**
   * Saves the file in its own way, where it is no Office file: a PDF writes the editor's changes
   * into the original (pdf.ts). Without it the binary goes back through x2t.
   */
  saveFile?: (api: Api, options: OpenOptions, withMedia: WithMedia) => Promise<Uint8Array>;
  /** Ein Feld, das ein Speichern nicht schließen soll, auch nicht durch Senden davor: eine Zelle (cell-saving.ts). */
  openInput?: (win: W, api: Api) => OpenInput;
  /**
   * Wo eine Kopie das Tippen abschneidet (pdf.ts isTyping): Das Speichern nimmt sie schon vor dem Senden,
   * samt dem offenen Feld, und bleibt dabei, wenn danach wieder jemand tippt (send-pending.ts).
   */
  copyBeforeSending?: (context: {
    win: W;
    api: Api;
    options: OpenOptions;
    withMedia: WithMedia;
  }) => EarlyCopy;
  /** The file as PDF/A with these fonts, where it is a PDF itself (pdf.ts). */
  pdfA?: (api: Api, options: OpenOptions, fonts: FontFile[], media: MediaFiles) => Promise<Uint8Array>;
};

export type KindContext<W, Api, S, E> = {
  win: W;
  api: Api;
  store: Store<S>;
  dispatch: (event: E | CoreEvent) => void;
  options: OpenOptions;
};

/**
 * The engine's plugin command with a promise around it. Its callback comes once the action is
 * finished (plugins.js shiftCommand), also when the script threw, then with undefined. However long
 * that takes: the engine cannot stop a script, so its change still comes.
 */
const runBuilder = (api: EngineApiBase<CommonEventArgs>, script: string): Promise<unknown> =>
  new Promise((resolve) => api.callCommand(script, true, resolve));

const subscribe = <Events extends CommonEventArgs, Out>(
  api: EngineApiBase<Events>,
  translators: Translators<Events, Out>,
  dispatch: (event: Out) => void,
): void => {
  for (const name of Object.keys(translators) as Array<keyof Events>) {
    const translate = translators[name] as (...args: unknown[]) => Out | null;
    api.asc_registerCallback(name, (...args) => {
      const event = translate(...args);
      if (event) dispatch(event);
    });
  }
};

/** Was jede Engine meldet: die Verbindung und wer sonst in der Datei ist. */
const subscribeShared = (
  win: EngineWindow,
  api: EngineApiBase<CommonEventArgs>,
  user: DocumentUser,
  dispatch: (event: CoreEvent) => void,
): void => {
  subscribe(api, coreEvents(win.Asc.c_oAscAsyncAction.Disconnect), dispatch);
  // Die Farbe, in der die Engine den Cursor zeichnet (word/api.js onCursor mit `useridoriginal`,
  // common/CollaborativeEditingBase.js Show_ForeignCursorLabel).
  const cursorColor = (id: string) => colorOf(win.AscCommon.getUserColorById(id, null, true));
  subscribe(api, participantEvents(user.id, cursorColor), dispatch);
};

const createDocInfo = (win: EngineWindow, options: OpenOptions, format: DocumentFormat, url: string) => {
  const user = new win.Asc.asc_CUserInfo();
  user.put_Id(options.user.id);
  user.put_FullName(options.user.name);

  const info = new win.Asc.asc_CDocInfo();
  info.put_Id(options.collaboration?.documentId ?? crypto.randomUUID());
  info.put_Url(url);
  info.put_Title(options.title);
  info.put_Format(format);
  info.put_UserInfo(user);
  const edit = options.mode !== "view";
  info.put_Permissions({ edit, download: true, print: true, comment: edit, review: edit });
  info.put_Mode(edit ? "edit" : "view");
  info.put_Lang(options.lang ?? "de");
  // A document's JS macros never run (document-scripts.ts says why; common/apiBase.js asc_runMacros).
  info.put_IsEnabledMacroses(false);
  // Fast co-editing, as web-apps chooses by default (documenteditor/mobile Main.jsx coEditMode).
  if (options.collaboration) info.put_CoEditingMode("fast");
  return info;
};

/**
 * The document as a PDF: the editor's print commands with the fonts it drew with, turned into a
 * PDF by x2t. The fonts come from the frame's own font folder, which the browser has cached.
 * An manchen beschädigten Bildern der geöffneten Datei bricht x2t ab. Der zweite Versuch nennt ihm keins ihrer
 * Bilder: Sie bleiben schwarz, aber alles andere kommt.
 */
const pdfExport = <Api extends { asc_nativeGetFile(): string }>(
  win: EngineWindow,
  api: Api,
  printCommands: ((api: Api) => Uint8Array) | undefined,
  { renderPdf, expectReply }: Pick<OpenOptions, "renderPdf" | "expectReply">,
  withMedia: WithMedia,
): OpenedDocument<CoreState>["exportPdf"] => {
  if (!printCommands || !renderPdf) return null;
  const draw = (urls: Pick<DocumentUrls, "getLocal">) => ({
    binary: documentBinary(api),
    commands: namePicturesInCommands(win.AscCommon.CMetafile, urls, () => printCommands(api)),
  });
  return async (pdfa = false) => {
    const { binary, commands } = draw(win.AscCommon.g_oDocumentUrls);
    const fonts = await engineFonts(win, expectReply, win.AscFonts.g_fonts_streams);
    return withMedia(
      (media) => renderPdf(binary, commands, fonts, media, pdfa),
      async (media) => {
        // Beim Schließen endet der Konverter und der Rahmen kommt weg; das ist kein Bild, an dem x2t abbricht.
        if (win.closed) throw new Error("The document was closed.");
        const unnamed = draw({ getLocal: () => undefined });
        return renderPdf(unnamed.binary, unnamed.commands, fonts, media, pdfa);
      },
    );
  };
};

/** The fonts the engine has loaded, as x2t embeds them (print.ts), read with the frame's own fetch. */
const engineFonts = (win: EngineWindow, expectReply: ExpectReply | undefined, streams?: FontStream[]) =>
  fontsForPdf(
    win.AscCommon.g_font_loader,
    streams,
    win.location.href,
    (url) => readFile(win, url, expectReply),
    builtInFonts(win.AscCommon.g_font_loader, win.AscFonts.getFontStream),
  );

/**
 * A PDF's own export: the PDF as saved, or drawn anew as PDF/A with the fonts the engine drew it
 * with (pdf.ts pdfA).
 */
const fileExport =
  <Api>(
    api: Api,
    options: OpenOptions,
    win: EngineWindow,
    withMedia: WithMedia,
    arrived: (() => Promise<void>) | undefined,
    saveFile: (api: Api, options: OpenOptions, withMedia: WithMedia) => Promise<Uint8Array>,
    pdfA:
      | ((api: Api, options: OpenOptions, fonts: FontFile[], media: MediaFiles) => Promise<Uint8Array>)
      | undefined,
  ): NonNullable<OpenedDocument<CoreState>["exportPdf"]> =>
  async (pdfa = false) => {
    await arrived?.();
    if (!pdfa) return saveFile(api, options, withMedia);
    if (!pdfA) throw new Error("This editor makes no PDF/A of a PDF.");
    // Jede zählt: Die Seiten zeichnet ein eigenes Modul, das nicht vermerkt, welche es öffnet (sdkjs
    // pdf/src/engine/drawingfile.js fontToMemory), und die noch niemand angesehen hat, noch gar nicht.
    const fonts = await engineFonts(win, options.expectReply);
    return withMedia((media) => pdfA(api, options, fonts, media));
  };

/** The document in the engine's binary format. */
const documentBinary = (api: { asc_nativeGetFile(): string }) =>
  new TextEncoder().encode(api.asc_nativeGetFile());

/**
 * An image from the user's computer, put in at the cursor: stored first, so that everyone in the
 * session can load it from its URL, then handed to the engine like an uploaded one
 * (common/apiBase.js _uploadCallback → _addImageUrl).
 */
const insertImage = (
  urls: DocumentUrls,
  images: ImageStore | undefined,
  pasting: Pasting,
): OpenedDocument<CoreState>["insertImage"] =>
  images
    ? async (bytes) => {
        const { name, url } = await images.upload(bytes);
        addImage(urls, name, url);
        await pasting.insertWhenFree(url);
      }
    : null;

/** What the engine still has to send, and to apply from others. */
type PendingApi = Pick<EngineApiBase<CommonEventArgs>, "_haveChanges" | "_haveOtherChanges">;

/** Die Bilder, mit denen ein Dokument kommt, und der Platzhalter für fehlende. */
const holdPictures = (win: EngineWindow) => {
  const { provide, release } = createMediaUrls(win.AscCommon.g_oDocumentUrls);
  // Wer geht, solange das Dokument noch lädt, nimmt den Rahmen weg, ohne `close` aufzurufen.
  win.addEventListener("pagehide", release);
  return {
    provide: (media: MediaFiles): void => {
      provide(media);
      providePlaceholder(win);
    },
    release,
  };
};

/**
 * Bilder aus eingefügtem Inhalt (pasted-images.ts): `start` übernimmt sie, sobald das Dokument zu sehen
 * ist. Wer nur ansieht, hat keinen Speicher dafür; sein Bild ginge sonst erst zum Server und käme abgelehnt zurück.
 */
const followPastedImages = (
  win: EngineWindow,
  api: EngineApiBase<CommonEventArgs>,
  { mode, images }: Pick<OpenOptions, "mode" | "images">,
  format: DocumentFormat,
  store: Pick<Store<CoreState>, "get" | "subscribe">,
  dispatch: (event: CoreEvent) => void,
) => {
  const missing = createListeners<MissingImage[]>();
  const isConnected = (state: CoreState) => state.document.connected;
  const pasting = trackPasting(
    { win, api },
    (value) => dispatch({ type: "pasting", value }),
    () => isConnected(store.get()),
  );
  const start = () =>
    takePastedImages({
      win,
      api,
      images: mode === "view" ? undefined : images,
      spreadsheet: format === EDITOR_FORMAT.cell,
      onMissing: missing.emit,
      connection: (limitMs) => waitFor(store, isConnected, limitMs),
      pasting,
    });
  return { pasting, onMissing: missing.add, start };
};

type Step = { point: unknown; size: number | undefined };

/** Auch wie viel darin steht: Einfügen beginnt ihn vor dem Laden der Schrift und füllt ihn danach (word/api.js asc_PasteData). */
const lastStepOf = ({ AscCommon: { History } }: EngineWindow): Step | undefined => {
  const point = History.Points?.[History.Index] as { Items?: unknown[] } | undefined;
  return point && { point, size: point.Items?.length };
};

/** How much of the log a save holds, and in a shared session of which one (SavedDocument). */
const heldBy = (
  channel: CollabChannel | undefined,
  progress: SessionProgress,
  api: PendingApi,
  step: Step | undefined,
): Omit<SavedDocument, "bytes"> => {
  const { seen, cuts, member } = progress;
  const index = heldIndex(progress, api._haveOtherChanges());
  return {
    seen,
    step,
    ...(api._haveChanges() ? { unsentAt: { seen, cuts } } : {}),
    ...(channel
      ? { session: { baseVersion: channel.baseVersion, index, key: channel.key, cuts, member } }
      : {}),
  };
};

/** Feeds the relay's messages into the session progress (session-progress.ts). */
const followProgress = (
  channel: CollabChannel | undefined,
  api: PendingApi,
  dispatch: (event: CoreEvent) => void,
) =>
  channel?.observe((json) =>
    dispatch({ type: "message", json, hasPending: api._haveOtherChanges(), key: channel.key }),
  ) ?? (() => {});

/** The document in the format of its file: a CSV, a PDF with the changes in it, or converted by x2t. */
const fileOf = async <Api extends { asc_nativeGetFile(): string }>(
  api: Api,
  {
    sheetText,
    saveFile,
  }: {
    sheetText?: (api: Api) => string[][];
    saveFile?: (api: Api, options: OpenOptions, withMedia: WithMedia) => Promise<Uint8Array>;
  },
  options: OpenOptions,
  file: FileFormat,
  withMedia: WithMedia,
): Promise<Uint8Array> => {
  if (file.format === "csv") return csvOf(api, sheetText, file.delimiter);
  if (saveFile) return saveFile(api, options, withMedia);
  if (file.format === "pdf") throw new Error("A PDF editor saves through saveFile.");
  const { format } = file;
  const binary = documentBinary(api);
  return (await withMedia((media) => options.convert(binary, "bin", format, media))).bytes;
};

/**
 * Where the engine gets the document from, and whether it talks to anyone.
 *
 * Alone: the offline URL makes sdkjs skip the Document Server (no socket, a local license answer)
 * and ask for the file through `_openChartOrLocalDocument`, which gets our bytes
 * (common/apiBase.js asc_setDocInfo, _coAuthoringInit).
 *
 * Together: sdkjs connects with what it finds in `window.io` (frame-socket.ts) and, after `auth`,
 * opens the "Editor.bin" URL the relay names in `documentOpen`, which is the URL it was given:
 * our binary as a blob in the frame, the same bytes for every participant.
 */
const connectEngine = (
  win: EngineWindow,
  api: EngineApiBase<CommonEventArgs>,
  binary: Uint8Array,
  collaboration: OpenOptions["collaboration"],
): string => {
  if (!collaboration) {
    api._openChartOrLocalDocument = () => api.asc_openDocumentFromBytes(binary);
    return win.AscCommon.offlineMode;
  }
  win.io = createFrameSocketIO(win, collaboration.channel);
  return win.URL.createObjectURL(new win.Blob([binary as BlobPart]));
};

/**
 * What web-apps switches on once a shared document is shown (common/mobile/lib/controller/
 * collaboration/Collaboration.jsx onDocumentReady): changes go out as they happen, every second.
 * Without the autosave gap the engine sends nothing.
 */
const startCoEditing = (win: EngineWindow, api: EngineApiBase<CommonEventArgs>): void => {
  retryBlockedUndo(api, win.AscCommon.CollaborativeEditing, () => win.AscCommon.History);
  forgetCutChanges(api, win.AscCommon.CollaborativeEditing, win.AscCommon.History);
  api.asc_SetFastCollaborative(true);
  api.asc_setAutoSaveGap(1);
};

/**
 * Öffnet nur zum Ansehen, wie applyMode von web-apps (documenteditor/mobile Main.jsx): Die Engine
 * lehnt jede Änderung ab. Geteilt liest sie trotzdem mit (common/apiBase.js isLiveViewer), im PDF nur
 * mit einem eigenen Schalter, den web-apps davor setzt (pdf/api.js isLiveViewer, pdfeditor/main
 * Main.js); in den anderen Editoren bewirkt er nichts. Was andere vor dem Öffnen geändert haben,
 * übernimmt das PDF damit nur, wenn schon beim Laden schnell zusammengearbeitet wird (pdf/api.js
 * _openDocumentEndCallback); sonst wäre kurz der alte Stand zu sehen.
 */
const startViewing = (api: EngineApiBase<CommonEventArgs>, shared: boolean): void => {
  if (shared) api.asc_SetFastCollaborative(true);
  api.asc_setPdfViewer(true);
  api.asc_setViewMode(true);
};

/** Die Engine fragt erst nach den Rechten, dann lädt sie; eine Tabelle auch beim Neuöffnen (cell-reopen.ts). */
const loadOncePermitted = (
  api: EngineApiBase<CommonEventArgs>,
  { mode, collaboration }: Pick<OpenOptions, "mode" | "collaboration">,
): void =>
  api.asc_registerCallback("asc_onGetEditorPermissions", () => {
    if (mode === "view") startViewing(api, Boolean(collaboration));
    api.asc_LoadDocument();
  });

/**
 * Fällt die Engine aus, während ein Speichern wartet, fehlt ihrer Kopie, was die anderen seither schreiben
 * (send-pending.ts sendBeforeSave). War sie es schon vorher, will jemand die Datei herunterladen.
 */
const unlessItFails = async (isFailed: () => boolean, wait: () => Promise<void>): Promise<void> => {
  const wasFailed = isFailed();
  await wait();
  if (!wasFailed && isFailed()) throw new Error("The engine failed.");
};

/** Die Kopien zum Speichern und zum Herunterladen, mit dem Text des offenen Felds (cell-saving.ts). */
const copiesOf = <Held, Csv>(
  input: OpenInput | undefined,
  {
    held,
    file,
    csv,
    arrived,
    ...sending
  }: Parameters<typeof copyAfterSending<Held>>[0] & {
    csv: () => Csv;
    arrived: (() => Promise<void>) | undefined;
  },
) => ({
  save: async ({ auto = false } = {}) => {
    // Ohne Grund zu warten beginnt die Kopie sofort, mit dem Stand von jetzt.
    if (arrived) await arrived();
    return copyAfterSending({ ...sending, ...withOpenInput(input?.copying, auto, { held, file }) });
  },
  exportAs: async () => readWithText(input, csv),
});

/** Was nach dem Hochladen einer Kopie gilt: angekommen, oder niemand weiß es (OpenedDocument). */
const savedMarks = (
  store: { get: () => CoreState },
  dispatch: (event: CoreEvent) => void,
  { readModified, stored, maybeStored }: ReturnType<typeof followModified>,
  api: Pick<PendingApi, "_haveChanges">,
  lastStep: () => Step | undefined,
  markUnchanged: () => void,
): Pick<OpenedDocument<CoreState>, "markSaved" | "markMaybeSaved"> => ({
  markSaved: ({ seen, unsentAt, step, position }) => {
    stored(position);
    markUnchanged();
    dispatch({ type: "stored", seen, unsentAt });
    readModified();
    // Hielt die Kopie nur Gesendetes, kam danach dazu, was die Engine jetzt noch hat; sonst sagt es ihr Verlauf. Beim
    // Laden einer Schrift sendet sie nichts, und kommt die während des Hochladens an, fehlt der Kopie der Text dazu.
    // Ihr Zeichen dafür ist mit `markUnchanged` weg, und das Protokoll weiß noch nichts davon.
    const last = lastStep();
    const isSameStep = step?.point === last?.point && step?.size === last?.size;
    if (api._haveChanges() && !(unsentAt && isSameStep)) dispatch({ type: "modified", value: true });
  },
  markMaybeSaved: ({ unsentAt, position }) => {
    maybeStored(position);
    // Was schon gesendet war, weiß das Relay (`schreibzeug:saved`).
    if (unsentAt) dispatch({ type: "stored", seen: store.get().session.saved, unsentAt });
    // Auch dann neu lesen: Beim Senden meldet die Engine es, bevor sie fertig ist (word/api.js isDocumentModified).
    readModified();
    // Ihr Zeichen kann seit einem `markSaved` weg sein, obwohl sie noch etwas zu senden hat.
    if (api._haveChanges()) dispatch({ type: "modified", value: true });
  },
});

/** Ob das Dokument offen ist, also weder noch lädt noch beim Öffnen gescheitert ist. */
const isOpen = (store: Pick<Store<CoreState>, "get">) => () => store.get().status === "ready";

/**
 * Opens an Office file in the engine of an already mounted frame. The engine of this build reads
 * only its binary format — its OOXML readers are not part of Euro-Office — so the file is converted
 * with x2t first, and saving converts back. The sequence follows the mobile editors of web-apps
 * (apps/*editor/mobile/src/controller/Main.jsx): create the API, set the document info, ask for
 * permissions, load.
 */
export const openDocument = <
  W extends EngineWindow,
  Events extends CommonEventArgs,
  Api extends EngineApiBase<Events>,
  S extends CoreState,
  E extends { type: string },
  Parts,
>(
  win: W,
  options: OpenOptions,
  binding: EditorBinding<W, Events, Api, S, E, Parts>,
): Promise<OpenedDocument<S> & Parts> => {
  const store = createStore<S>(binding.initialState);
  const file = fileFormatOf(options, binding.format);
  const dispatch = (event: E | CoreEvent) =>
    store.set((state) => (isCoreEvent(event) ? reduceCore(state, event) : binding.reduce(state, event as E)));

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    const onFailure = (message: string) =>
      settle(() => {
        dispatch({ type: "error", message });
        reject(new Error(message));
      });
    const timer = setTimeout(
      () => onFailure("The document did not open in time."),
      options.timeoutMs ?? 60_000,
    );

    const fail = (error: unknown) => onFailure(error instanceof Error ? error.message : String(error));

    const start = (converted: Promise<Converted>) => {
      const api = binding.createApi(win, options);
      const urls = win.AscCommon.g_oDocumentUrls;
      const pictures = holdPictures(win);
      // The document with the images it holds: those it came with and those added since, by
      // anyone (others' images arrive by name, and the relay says where they are; collab.ts).
      const base = api as unknown as EngineApiBase<CommonEventArgs>;
      const withMedia = withMediaOf(urls, win, options.expectReply, () => themePictures(base));
      endSilentFontRequests(win, isOpen(store));
      const stopProgress = followProgress(options.collaboration?.channel, base, dispatch);
      subscribeShared(win, base, options.user, dispatch);
      subscribe(api, binding.events(win, api), dispatch);
      keepEngineFocus(win, () => api.getFocusElement(), options.phone === true);
      const screenReader = followScreenReader(win, base, options.screenReader === true, dispatch);
      const shortcuts = followShortcuts(win);
      const pasted = followPastedImages(win, base, options, binding.format, store, dispatch);
      const input = binding.openInput?.(win, api);
      const progress = followModified(api, input, store, dispatch);
      base.asc_registerCallback("asc_onDocumentModifiedChanged", progress.readModified);
      const parts = binding.setup({ win, api, store, dispatch, options });
      const { saveFile } = binding;
      const { channel } = options.collaboration ?? {};
      const { inputArrived } = binding;
      const leaving: { since?: number } = {};
      const leavingSince = () => leaving.since;
      const arrived = inputArrived && (() => inputArrived(win, api, options, leavingSince));
      const isFailed = () => store.get().document.failed;
      const lastStep = () => lastStepOf(win);

      const opened: OpenedDocument<S> & Parts = {
        ...parts,
        store,
        ...copiesOf(input, {
          held: () => heldBy(channel, store.get().session, base, lastStep()),
          file: () => fileOf(api, binding, options, file, withMedia),
          csv: () => csvOf(api, binding.sheetText, "semicolon"),
          arrived: arrived && (() => unlessItFails(isFailed, arrived)),
          send: () => sendBeforeSave(api, channel, { store, dispatch, isTyping: input?.isOpen }),
          early: channel && binding.copyBeforeSending?.({ win, api, options, withMedia }),
        }),
        ...savedMarks(store, dispatch, progress, api, lastStep, () => binding.markUnchanged(api)),
        resize: (options) => binding.resize(api, options),
        onShortcut: shortcuts.add,
        onImagesMissing: pasted.onMissing,
        // A PDF is its own PDF: exporting it is saving it, or drawing it anew as PDF/A.
        exportPdf:
          saveFile && file.format === "pdf"
            ? fileExport(api, options, win, withMedia, arrived, saveFile, binding.pdfA)
            : pdfExport(win, api, binding.printCommands, options, withMedia),
        insertImage: insertImage(urls, options.images, pasted.pasting),
        runBuilder: (script) => valueIfGranted(base, () => runBuilder(base, script)),
        setScreenReader: screenReader.set,
        focus: () => (binding.typingIn?.(api, win) ?? api.getFocusElement()).focus(),
        leave: () => {
          leaving.since ??= Date.now();
        },
        stay: () => {
          delete leaving.since;
        },
        close: () => {
          shortcuts.stop();
          pictures.release();
          screenReader.stop();
          stopProgress();
          api.asc_CloseFile?.();
        },
      };

      loadOncePermitted(base, options);
      base.asc_registerCallback("asc_onDocumentContentReady", () => {
        // Eine Tabelle öffnet sich bei Ansehenden auch später neu (cell-reopen.ts): Alles hier gilt dann schon.
        if (settled) return;
        if (options.collaboration) startCoEditing(win, base);
        pasted.start();
        // The engine makes its input right after telling that the content is ready (word/api.js
        // OpenDocument: onDocumentContentReady, then WordControl.InitControl).
        queueMicrotask(() => labelEngineInput(api.getFocusElement(), options.title));
        // The engine's shortcut table stays empty unless the UI fills it, so Strg+B or Strg+K did
        // nothing; web-apps resets it to the defaults once an editor runs (common/main/lib/controller/
        // Shortcuts.js → common/apiBase.js asc_resetAllShortcutTypes). shortcuts.ts takes some out again.
        base.asc_resetAllShortcutTypes();
        const onHeld = (value: boolean) => dispatch({ type: "held", value });
        binding.contentReady(api, win, { ...openedAs(options), onHeld, leavingSince });
        settle(() => {
          dispatch({ type: "ready" });
          resolve(opened);
        });
      });
      const endInput = () => binding.endInput?.(api);
      takeOverInput(win, base, { onFailure, endInput, isOpen: isOpen(store), binding });

      // The API loads the rest of the engine (sdk-all.js, 18 MB) as soon as it exists
      // (common/apiBase.js _init → loadSdk), so that runs while x2t still converts. The document
      // info follows once the file is converted, as web-apps sets it only after the API is made
      // and its events are bound (documenteditor/mobile Main.jsx: new asc_docs_api, bindEvents,
      // later loadDocument → asc_setDocInfo).
      converted
        .then(({ bytes: binary, media }) => {
          // Der Rahmen kann schon weg sein; dann gäbe niemand die Bilder wieder frei.
          if (win.closed) return;
          pictures.provide(media);
          const url = connectEngine(win, base, binary, options.collaboration);
          api.asc_setDocInfo(createDocInfo(win, options, binding.format, url));
          api.asc_getEditorPermissions();
        })
        .catch(fail);
    };

    try {
      start(options.converted ?? toBinary(options, file));
    } catch (error) {
      fail(error);
    }
  });
};
