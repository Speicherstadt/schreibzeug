/** cell/view/WorksheetView.js: was von einem Blatt zu sehen und was darauf ausgewählt ist; Zeilen und Spalten ab 0. */
export type SheetPlace = {
  model: { getName(): string; selectionRange: { getLast(): { clone(): object } } };
  getVisibleRange(): { r1: number; c1: number };
  setSelection(range: object): void;
  /** Rollt um so viele Schritte; einer ist eine Zeile in Standardhöhe, nicht die nächste Zeile. */
  scrollVertical(steps: number): void;
  scrollHorizontal(steps: number): void;
  getVScrollStep(): number;
  getHScrollStep(): number;
  /** Wie viele Schritte von `to` bis `from` liegen; mit `true` ohne das angeschnittene Stück. */
  _rowDiffToSmooth(from: number, to: number, skipScrollCorrect: true): number;
  _colDiffToSmooth(from: number, to: number, skipScrollCorrect: true): number;
  /** Wie viele Pixel der ersten Zeile und Spalte oben und links abgeschnitten sind. */
  getScrollCorrect(): number;
  getHorizontalScrollCorrect(): number;
};

/** cell/model/Workbook.js: Kommentare eines Blatts oder der ganzen Mappe. */
export type Commented = { aComments: { asc_getId(): string }[] };

/** cell/view/WorkbookView.js: Beim Neuöffnen entsteht eine neue, auf denselben Elementen. */
export type RetiringView = {
  removeEventListeners(): void;
  cellEditor: { removeEventListeners(): void };
  /** Hört auf das Schließen des Fensters; ohne offene Formel rührt es `wb` dann nicht an. */
  externalSelectionController: { wb: unknown };
  /** common/Scrolls/mobileTouchManagerBase.js: gibt es auch am Rechner; `delegate` führt zur Ansicht. */
  MobileTouchManager?: { delegate: unknown } | undefined;
};

/** cell/view/EventsController.js: einer für alle Ansichten, `init` gibt ihm die nächste. */
export type EventsController = {
  init(...args: unknown[]): unknown;
  vsbApi: unknown;
  hsbApi: unknown;
};

/** Was das Neuöffnen in cell/api.js und common/apiBase.js berührt. */
export type ReopeningApi = {
  asc_CloseFile?(): void;
  asc_getZoom(): number;
  asc_setZoom(factor: number): void;
  asc_getWorksheetsCount(): number;
  asc_getWorksheetName(index: number): string;
  asc_getWorksheetId(index: number): string;
  asc_getActiveWorksheetIndex(): number;
  asc_showWorksheet(index: number): void;
  asc_showComments(resolved: boolean): void;
  asc_Resize(): void;
  onDocumentContentReady(): void;
  wbModel: Commented & { getWorksheet(index: number): Commented };
  CoAuthoringApi: { onChangesIndex?(length: number): void };
  controller: EventsController;
  /** common/editorscommon.js: ob die Engine selbst auf Maus und Fenster hört. */
  frameManager: { isInitFrameManager: boolean };
  /** common/apiBase.js: ob eine Aktion läuft, die das Bearbeiten sperrt, wie „Verbindung weg“. */
  isActionWithRestriction(): boolean;
  sync_EndAction(type: number, id: number, restriction?: number): void;
  wb: RetiringView & { getWorksheet(): SheetPlace };
};

/** common/commonDefines.js */
type ActionConstants = {
  c_oAscAsyncActionType: { Information: number };
  c_oAscAsyncAction: { Disconnect: number };
  c_oAscRestrictionType: { View: number };
};

/** common/editorscommon.js CDocumentUrls */
type ImageUrls = { getUrls(): Record<string, string>; addUrls(urls: Record<string, string>): void };

type Timers = Pick<Window, "setInterval" | "clearInterval">;

/** Jedes Blatt nach seiner Stelle. */
const sheetsOf = <Value>(api: ReopeningApi, read: (index: number) => Value): Value[] =>
  Array.from({ length: api.asc_getWorksheetsCount() }, (_, index) => read(index));

const placeOf = (api: ReopeningApi) => {
  const sheet = api.wb.getWorksheet();
  return {
    id: api.asc_getWorksheetId(api.asc_getActiveWorksheetIndex()),
    name: sheet.model.getName(),
    selection: sheet.model.selectionRange.getLast().clone(),
    first: sheet.getVisibleRange(),
    cut: { top: sheet.getScrollCorrect(), left: sheet.getHorizontalScrollCorrect() },
    zoom: api.asc_getZoom(),
  };
};

type Place = ReturnType<typeof placeOf>;

/** Das Blatt von vorher, auch wenn sein Name zurückgenommen ist; -1, wenn es das Blatt selbst ist. */
const indexOf = (api: ReopeningApi, { id, name }: Place): number => {
  const index = sheetsOf(api, api.asc_getWorksheetId.bind(api)).indexOf(id);
  return index < 0 ? sheetsOf(api, api.asc_getWorksheetName.bind(api)).indexOf(name) : index;
};

const goBackTo = (api: ReopeningApi, place: Place): void => {
  const { selection, first, cut, zoom } = place;
  if (api.asc_getZoom() !== zoom) api.asc_setZoom(zoom);
  const index = indexOf(api, place);
  // Dann bleibt das Blatt, das die Engine zeigt.
  if (index < 0) return;
  api.asc_showWorksheet(index);
  const sheet = api.wb.getWorksheet();
  sheet.setSelection(selection);
  // Nicht mit `scrollToCell`: Das rollt um so viele Standardhöhen, wie Zeilen dazwischen liegen (WorksheetView.js).
  const now = sheet.getVisibleRange();
  const down = (cut.top - sheet.getScrollCorrect()) / sheet.getVScrollStep();
  sheet.scrollVertical(sheet._rowDiffToSmooth(first.r1, now.r1, true) + down);
  const right = (cut.left - sheet.getHorizontalScrollCorrect()) / sheet.getHScrollStep();
  sheet.scrollHorizontal(sheet._colDiffToSmooth(first.c1, now.c1, true) + right);
};

/** Die Kennungen aller Kommentare. Nach dem Neuöffnen meldet die Engine nur die, die es gibt, keinen, der fehlt. */
const commentIdsOf = (api: ReopeningApi): Set<string> =>
  new Set(
    [api.wbModel, ...sheetsOf(api, (index) => api.wbModel.getWorksheet(index))].flatMap(({ aComments }) =>
      aComments.map((comment) => comment.asc_getId()),
    ),
  );

/**
 * Die alte Ansicht hörte sonst weiter auf die Eingabezeile und hielte das alte Blatt fest. Die Engine räumt sie nur
 * auf, wenn sie selbst eingebettet ist (cell/api.js asc_CloseFile, `isFrameEditor`).
 */
const retireView = (view: RetiringView): void => {
  view.removeEventListeners();
  view.cellEditor.removeEventListeners();
  view.externalSelectionController.wb = null;
};

/** cell/view/EventsController.js `_createScrollBars`; die Ecke entsteht jedes Mal neu, auch wenn es sie schon gibt. */
const SCROLLBAR_IDS = ["ws-v-scrollbar", "ws-h-scrollbar", "ws-scrollbar-corner"];

/**
 * Der Controller bleibt und bekommt mit `init` die neue Ansicht. Auf Maus und Fenster hört er schon; noch einmal, und
 * jeder Klick zählte doppelt. Die alten Rollbalken gehen erst jetzt, wie in der Versionsgeschichte (cell/api.js, beim
 * Öffnen): Wer vorher noch rollt, braucht sie.
 */
const takeNextView = ({ controller, frameManager }: ReopeningApi, page: Document): void => {
  const { init } = controller;
  controller.init = (...args) => {
    for (const id of SCROLLBAR_IDS) page.getElementById(id)?.remove();
    controller.vsbApi = null;
    controller.hsbApi = null;
    const { isInitFrameManager } = frameManager;
    frameManager.isInitFrameManager = false;
    try {
      return init.apply(controller, args);
    } finally {
      frameManager.isInitFrameManager = isInitFrameManager;
    }
  };
};

/**
 * Jedes Öffnen beginnt einen Zeitgeber, der alle 40 ms speichern will (common/apiBase.js onDocumentContentReady), und
 * keiner endet je. Mit jedem Neuöffnen käme einer dazu.
 */
const keepOneTimer = (api: ReopeningApi, win: Timers): void => {
  const { onDocumentContentReady: ready } = api;
  const { setInterval: start } = win;
  const begun: number[] = [];
  api.onDocumentContentReady = () => {
    for (const timer of begun.splice(0)) win.clearInterval(timer);
    win.setInterval = ((...args: Parameters<typeof start>) => {
      const timer = start.apply(win, args);
      begun.push(timer);
      return timer;
    }) as typeof start;
    try {
      ready.call(api);
    } finally {
      win.setInterval = start;
    }
  };
};

/** So lange nach dem letzten Öffnen wartet das nächste: Wer mehrmals schnell zurücknimmt, löst nur wenige aus. */
export const REOPEN_PAUSE_MS = 1_000;

/**
 * Nimmt jemand in einer Tabelle etwas zurück, öffnet die Engine sie bei allen, die nur ansehen, im selben Rahmen neu:
 * Anders als Text und Präsentation kann sie fremde Änderungen nicht zurücknehmen (cell/api.js `onChangesIndex`). Dabei
 * vergisst sie, was zu sehen war, und die Adressen der Bilder (`asc_CloseFile`). Beides bleibt hier erhalten.
 *
 * `length` sagt, wie lang das Protokoll jetzt ist. Was sie in der Pause oder während des Öffnens nicht zurücknimmt,
 * holt die Frage danach nach: Hat sie mehr als das Protokoll, öffnet sie noch einmal.
 */
export const followCuts = (
  api: ReopeningApi,
  { win, urls, length }: { win: Timers & Pick<Window, "document">; urls: ImageUrls; length: () => number },
) => {
  const before: {
    place?: ReturnType<typeof placeOf> | undefined;
    touch?: RetiringView["MobileTouchManager"];
    isReopening?: true;
  } = {};
  const { asc_CloseFile: close } = api;
  keepOneTimer(api, win);
  api.asc_CloseFile = () => {
    before.place = placeOf(api);
    if (!before.isReopening) takeNextView(api, win.document);
    before.isReopening = true;
    const images = { ...urls.getUrls() };
    before.touch = api.wb.MobileTouchManager;
    retireView(api.wb);
    close?.call(api);
    urls.addUrls(images);
  };
  return {
    /** Nach jedem Öffnen. Beim ersten zeigt cell.ts `contentReady` das Blatt. */
    opened: () => {
      const { place, touch } = before;
      before.place = undefined;
      // Erst jetzt: Wer vorher noch rollt, braucht ihn. Die Engine behält ihn als Zuhörer (asc_onEditCell).
      if (touch) touch.delegate = null;
      if (place) {
        api.asc_showWorksheet(api.asc_getActiveWorksheetIndex());
        api.asc_showComments(false);
        api.asc_Resize();
        goBackTo(api, place);
      }
      // Jedes Öffnen bringt einen neuen Kanal mit eigenem Zuhörer (common/apiBase.js reopenFileWithReconnection).
      const { CoAuthoringApi: relay } = api;
      const { onChangesIndex: takeBack } = relay;
      if (!takeBack) return;
      if (place) relay.onChangesIndex = () => undefined;
      const resume = () => {
        relay.onChangesIndex = takeBack;
        takeBack.call(relay, length());
      };
      setTimeout(resume, place ? REOPEN_PAUSE_MS : 0);
    },
  };
};

/**
 * Bricht die neue Verbindung vor der Anmeldung ab, sagt die Engine „Verbindung weg“. Beenden würde sie das nur, wenn sie
 * sich schon einmal angemeldet hatte (common/docscoapi.js `_onAuth`), und neu geöffnet tut sie es zum ersten Mal.
 */
const endDisconnect = (api: ReopeningApi, Asc: ActionConstants): void => {
  if (!api.isActionWithRestriction()) return;
  const { c_oAscAsyncActionType: type, c_oAscAsyncAction: action, c_oAscRestrictionType: restriction } = Asc;
  api.sync_EndAction(type.Information, action.Disconnect, restriction.View);
};

/** Richtet es für eine Tabelle ein, die jemand nur ansieht. Ohne andere kürzt niemand etwas. */
export const reopenAfterCuts = (
  win: Timers &
    Pick<Window, "document"> & { Asc: ActionConstants; AscCommon: { g_oDocumentUrls: ImageUrls } },
  api: ReopeningApi & {
    asc_registerCallback(
      name: "asc_onDocumentContentReady" | "asc_onAuthParticipantsChanged",
      told: () => void,
    ): void;
  },
  store: { get(): { session: { seen: number }; comments: readonly { id: string }[] } },
  dispatch: (event: { type: "commentsRemoved"; ids: string[] }) => void,
): void => {
  const urls = win.AscCommon.g_oDocumentUrls;
  const cuts = followCuts(api, { win, urls, length: () => store.get().session.seen });
  api.asc_registerCallback("asc_onAuthParticipantsChanged", () => endDisconnect(api, win.Asc));
  api.asc_registerCallback("asc_onDocumentContentReady", () => {
    cuts.opened();
    const there = commentIdsOf(api);
    const ids = store.get().comments.flatMap(({ id }) => (there.has(id) ? [] : [id]));
    if (ids.length > 0) dispatch({ type: "commentsRemoved", ids });
  });
};
