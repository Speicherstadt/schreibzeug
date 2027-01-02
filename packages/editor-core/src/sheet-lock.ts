import { LOCKED_BY_OTHERS } from "./cell-lock";
import type { CellEngineApi } from "./engine-types";
import { afterHeldInput } from "./held-commands";
import { isCellOpen } from "./open-cell";

/*
 * Blätter hinzufügen, auch für eine Pivot-Tabelle, umbenennen und löschen, zu zweit (#723, #746).
 *
 * Die Engine fragt dafür nach einer Sperre vom Typ „Blatt“. Hält jemand anderes irgendeine davon, bekommt sie keine,
 * auch nicht für ein anderes Blatt, damit nicht zwei zusammen alle löschen (cell/model/CollaborativeEditing.js
 * getLockIntersection; im Relay collab/locks.ts). Dann tut sie nichts und sagt es dem Aufrufer nicht. Frei wird die
 * Sperre erst, wenn die Änderung der anderen Person gespeichert und hier übernommen ist.
 *
 * Deshalb sieht der Editor hier zu, was aus der Frage wird, und versucht es nach einer Absage wieder.
 */

/** Wie oft er es wieder versucht; kennt die Engine die Sperre schon, fragt sie das Relay dabei nicht. */
const RETRY_MS = 100;

/** So lange wartet ein Befehl höchstens, wie ein Kommentar (comment-lock.ts). */
const WAIT_LIMIT_MS = 10_000;

type Answer = (isGranted: boolean) => void;

/** cell/model/CollaborativeEditing.js, so weit es diese Datei braucht. */
export type SheetLocks = {
  /** Antwortet sofort, wenn niemand sonst da ist oder die Engine die Sperre schon kennt; sonst antwortet das Relay. */
  lock(wanted: object[], answer?: Answer): boolean;
  getLockIntersection(wanted: object, holder: number, onlySheet: boolean): object | false;
  /** Ob noch jemand da ist. */
  getCollaborativeEditing(): boolean;
  Set_GlobalLock(isLocked: boolean): void;
  onStartCheckLock(): void;
  addCheckLock(wanted: object): void;
  /** Was die Engine mit der Antwort des Relays tut: nach einem Ja die Sperre als eigene eintragen, dann antworten. */
  onCallbackAskLock(result: { lock: true }, answer?: Answer): void;
};

/**
 * Sagt zu, ohne das Relay zu fragen, und lässt die Engine dasselbe tun wie nach dessen Ja (`lock`, `onEndCheckLock`).
 * Ohne die Sperre einzutragen, fragte sie für das erste Feld der Tabelle das Relay, und sein Name käme zu früh
 * (cell-pivot.ts `nameValues`).
 */
const grantIn =
  (editing: SheetLocks): SheetLocks["lock"] =>
  (wanted, answer) => {
    editing.onStartCheckLock();
    for (const each of wanted) editing.addCheckLock(each);
    editing.Set_GlobalLock(true);
    editing.onCallbackAskLock({ lock: true }, answer);
    return true;
  };

/**
 * Was aus einem Befehl an den Blättern wurde. `locked`: Es war zu lange gesperrt, oder er wurde abgebrochen;
 * `protected`: Die Datei lässt ihre Blätter nicht umbenennen oder löschen; `gone`: Das Blatt gibt es nicht mehr;
 * `invalid`: Der Name geht nicht, es ist das letzte Blatt, oder der Bereich taugt nicht für eine Pivot-Tabelle.
 */
export type SheetOutcome = "done" | "locked" | "protected" | "gone" | "invalid";

/**
 * Ruft den Befehl der Engine auf und meldet, ob sie die Sperre dafür bekam. Gibt zurück, ob sie überhaupt fragte.
 * Gilt die Frage nicht mehr (`isCurrent`), bekommt auch die Engine ein Nein, sonst führte sie den Befehl so aus, wie er
 * beim Fragen gemeint war.
 */
const watchLock = (editing: SheetLocks, run: () => void, isCurrent: () => boolean, onAnswer: Answer) => {
  const { lock } = editing;
  const state = { isAsked: false };
  editing.lock = (wanted, answer) => {
    state.isAsked = true;
    return lock.call(editing, wanted, (isGranted) => {
      // Auch nach einem Ja: Eine Änderung, die davor kam, kann noch warten, und bis dahin gilt ihre Sperre hier weiter.
      const isFree = wanted.every((each) => !editing.getLockIntersection(each, LOCKED_BY_OTHERS, false));
      const isAccepted = isGranted && isFree && isCurrent();
      // Eine neue Pivot-Tabelle fragt jetzt noch einmal, auf ihrem neuen Blatt (cell/api.js _changePivotWithLockExt).
      // Das kennt noch niemand sonst. Ginge die Frage ans Relay, bliebe nach einer Absage ein leeres Blatt: Speichert
      // die Engine gerade, ginge sie erst danach hinaus, und dann kann jemand anderes ein Blatt gesperrt haben.
      // Allein antwortet die Engine selbst sofort, und das Relay muss die Sperre kennen: Sie gilt dort über das
      // Speichern hinaus (`sendChanges`), und wer dazukommt, schriebe sonst in dieselbe Zelle.
      editing.lock = editing.getCollaborativeEditing() ? grantIn(editing) : lock;
      try {
        answer?.(isAccepted);
      } finally {
        editing.lock = lock;
      }
      onAnswer(isAccepted);
    });
  };
  try {
    run();
  } finally {
    editing.lock = lock;
  }
  return state.isAsked;
};

/** Die Blätter, wie die Engine sie gerade hat; gemeldet hat sie sie vielleicht noch nicht. */
const sheetsIn = (api: CellEngineApi): string =>
  JSON.stringify(
    Array.from({ length: api.asc_getWorksheetsCount() }, (_, index) => [
      api.asc_getWorksheetId(index),
      api.asc_getWorksheetName(index),
    ]),
  );

type WaitOptions = {
  /** Die Person will nicht länger warten. */
  signal?: AbortSignal | undefined;
  /**
   * Der Befehl wechselt das Blatt nicht und geht auch neben einer Zelle, die eine falsche Formel offen hält. Sonst
   * vergäße die Engine deren Blatt (cell/view/WorkbookView.js updateWorksheetByModel) und stürzte ab, wenn sie schließt.
   */
  staysOnSheet?: boolean;
};

/**
 * Führt `run` aus, sobald kein Blatt gesperrt ist, und hinter allem, was davor getippt wurde. `run` läuft bei jedem
 * Versuch neu, denn inzwischen können die Blätter andere sein; gibt es etwas zurück, ist es ohne die Engine entschieden.
 */
export const withSheetLock = (
  api: CellEngineApi,
  run: () => SheetOutcome | undefined,
  { signal, staysOnSheet = false }: WaitOptions = {},
): Promise<SheetOutcome> =>
  new Promise((resolve) => {
    /** `isStuck`: Die Zelle war beim Klick schon offen, schließt nicht, und der Befehl geht trotzdem. */
    const state = { isDone: false, isStuck: false };
    const finish = (outcome: SheetOutcome) => {
      state.isDone = true;
      clearTimeout(limit);
      resolve(outcome);
    };
    // Ab dem Klick: Ohne Verbindung fällt weg, was hinter Getipptem wartet, und niemand riefe `attempt`.
    const limit = setTimeout(() => finish("locked"), WAIT_LIMIT_MS);
    signal?.addEventListener("abort", () => finish("locked"));
    // Lädt eine Schrift zu fremden Änderungen, hat die Engine die Blätter schon geändert, es aber noch nicht gemeldet
    // (cell/model/Workbook.js DeserializeHistory): `run` träfe ein anderes. Und wer weiterschreibt, während der Befehl
    // wartet, soll nicht mitten im Wort auf einem neuen Blatt landen.
    const isHeldUp = () => api.isLongAction() || (isCellOpen(api) && !state.isStuck);
    const attempt = (): unknown => {
      const { collaborativeEditing: editing } = api;
      if (state.isDone || !editing) return;
      const later = () => setTimeout(attempt, RETRY_MS);
      state.isStuck &&= isCellOpen(api);
      if (isHeldUp()) return later();
      const sheets = sheetsIn(api);
      const decided: { outcome?: SheetOutcome | undefined } = {};
      const isAsked = watchLock(
        editing,
        () => {
          decided.outcome = run();
        },
        // Die Engine merkt sich Stelle und Name schon beim Fragen. Speichert sie gerade, fragt sie erst danach und
        // übernimmt vorher Fremdes (common/docscoapi.js askLock, cell/api.js _onSaveCallbackInner).
        () => !state.isDone && !isHeldUp() && sheetsIn(api) === sheets,
        (isAccepted) => (isAccepted ? finish("done") : later()),
      );
      if (decided.outcome) finish(decided.outcome);
      // Ohne zu fragen lehnt die Engine auch ab, solange sie noch auf eine andere Antwort wartet.
      else if (!isAsked) later();
    };
    afterHeldInput(api, () => {
      // Solange eine Zelle offen ist, übernimmt die Engine nichts von anderen (cell/api.js _autoSaveInner).
      if (!state.isDone) state.isStuck = api.asc_closeCellEditor() === false && staysOnSheet;
      attempt();
    });
  });
