import type { PdfDocument, PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Seiten eines PDFs anhängen, zu zweit nacheinander.
 *
 * Hängen zwei im selben Moment an, hält jede Engine ihren eigenen, noch nicht gesendeten Schritt für den, der gilt,
 * und lässt den Inhalt der fremden Seiten weg (common/CollaborativeEditingBase.js private_AddOverallChange;
 * common/HistoryCommon.js CChangesBaseProperty `Merge`): Alle Seiten waren zu sehen, in der Datei standen nur die
 * eigenen. Die Engine hat dafür eine Sperre (pdf/src/document.js `locks.merge`), fragt aber nur beim Einfügen aus der
 * Zwischenablage nach ihr, und dort erst hinterher: Lehnt das Relay ab, nimmt sie die Seiten ohne Hinweis zurück
 * (CheckActionLock; word/Editor/CollaborativeEditing.js OnCallback_AskLock). Hier fragt Schreibzeug vorher und wartet.
 */

/** pdf/src/document.js `AscLockTypeElemPDF.Document` */
const WHOLE_DOCUMENT = 3;

/** common/commonDefines.js `c_oAscLockTypes`: kLockTypeNone */
export const NOT_LOCKED = 1;

/** Was mit einem PDF geschieht, das nicht gleich angehängt wird. */
export type AppendNotices = {
  /** Es wartet noch; danach wird es angehängt oder `onEnded` gerufen. */
  onWait: () => void;
  /** Die Engine nimmt nichts mehr an, bis die Seite neu geladen ist: Es wird nicht mehr angehängt. */
  onEnded: () => void;
};

/** So oft fragt es wieder, solange jemand anderes anhängt. */
const RETRY_MS = 40;

/** Danach erfährt die Person, dass ihr PDF noch wartet. */
const NOTICE_MS = 2000;

/** pdf/src/viewer.js PropLocker */
export type MergeLock = {
  GetId(): string;
  /** common/editorscommon.js CLock: merkt für OnEnd_CheckLock vor, ob das Relay zu fragen ist. */
  Lock: {
    Check(block: { type: number; objId: string; guid: string }): void;
    /** common/commonDefines.js `c_oAscLockTypes` */
    Get_Type(): number;
    Set_Type(type: number, redraw: boolean): void;
  };
};

/** word/Editor/CollaborativeEditing.js, auch für PDFs (pdf/src/CollaborativeEditing.js). */
export type LockCheck = {
  OnStart_CheckLock(): void;
  /** Mit `answer` wartet die Engine auf das Relay; ohne Verbindung oder mit eigener Sperre antwortet sie selbst. */
  OnEnd_CheckLock(ignoreInFastMode: false, answer: (isRefused: boolean) => void): boolean;
};

/** common/docscoapi.js: was die Engine von den Sperren beim Relay weiß; `_CoAuthoringApi` spricht mit ihm. */
export type KnownLocks = { CoAuthoringApi: { _CoAuthoringApi?: { _locks: Record<string, unknown> } } };

/**
 * Fragt nach der Sperre fürs Anhängen; bis zur Antwort nimmt die Engine nichts an.
 *
 * Kommt die Antwort nicht in zehn Sekunden, gibt die Engine auf, merkt sich die Frage aber weiter und sagt danach
 * jedes Mal selbst ab, ohne das Relay zu fragen (common/docscoapi.js askLock, `state` 1; nach einer späten Zusage
 * `state` 2). Hält nach ihrem eigenen Stand niemand die Sperre, gilt der Vermerk nicht mehr.
 */
export const askForMergeLock = (
  { Api, CollaborativeEditing: together, locks }: PdfDocument,
  answer: (isRefused: boolean) => void,
): void => {
  const id = locks.merge.GetId();
  if (locks.merge.Lock.Get_Type() === NOT_LOCKED) delete Api.CoAuthoringApi._CoAuthoringApi?._locks[id];
  together.OnStart_CheckLock();
  locks.merge.Lock.Check({ type: WHOLE_DOCUMENT, objId: id, guid: id });
  together.OnEnd_CheckLock(false, answer);
};

/**
 * Führt aus, was Seiten anhängt, sobald die Sperre dafür hier liegt und alles von den anderen eingespielt ist. Die
 * Sperre gibt die Engine mit dem Speichern danach selbst frei; reißt die Verbindung vorher ab, tut es das Relay
 * (apps/server/src/collab/session.ts).
 */
export const createAppendQueue = (win: PdfWindow, api: PdfEngineApi) => {
  const waiting: { run: () => void; end: () => void }[] = [];

  const runAll = () => {
    for (const { run } of waiting.splice(0))
      try {
        run();
      } catch (error) {
        // Sonst fiele weg, was dahinter wartet, und die Engine meldete die Antwort des Relays noch einmal.
        reportError(error);
      }
  };

  const ask = () => {
    // Nach einer Trennung, von der sie nicht zurückkommt, bleibt die Engine gesperrt (common/apiBase.js
    // setViewModeDisconnect).
    if (api.getViewMode()) {
      for (const { end } of waiting.splice(0)) end();
      return;
    }
    const doc = api.getPDFDoc();
    const { CollaborativeEditing: together } = doc;
    const retry = () => void win.setTimeout(ask, RETRY_MS);
    if (together.Get_GlobalLock() || together.Have_OtherChanges()) return retry();
    askForMergeLock(doc, (isRefused) => {
      // Das Relay sagt auch zu, wenn die andere Person eben fertig wurde und ihre Seiten hier noch nicht
      // eingespielt sind.
      if (isRefused || together.Have_OtherChanges()) retry();
      else runAll();
    });
  };

  return (run: () => void, notices?: AppendNotices): void => {
    const entry = { run, end: () => notices?.onEnded() };
    waiting.push(entry);
    if (waiting.length === 1) ask();
    if (waiting.includes(entry) && notices)
      win.setTimeout(() => {
        if (waiting.includes(entry)) notices.onWait();
      }, NOTICE_MS);
  };
};
