import { LOCKED_BY_OTHERS } from "./cell-lock";

/**
 * Zu zweit öffnet die Engine eine Zelle, ohne auf die Sperre vom Relay zu warten. Lehnt es ab, schließt
 * sie die Zelle, die gerade offen ist, und verwirft den Text (cell/view/WorkbookView.js `_onEditCell`,
 * `editLockCallback`). War Enter schneller, steht der Wert aber schon im Blatt und bliebe dort: beide
 * sähen dauerhaft Verschiedenes (#390). Und schreibt die Person schon in der nächsten Zelle, träfe es
 * diese. In Tabellen wartet die Engine nämlich nicht: `Set_GlobalLock` tut dort nichts, anders als in Text
 * und Präsentation, und mehrere Fragen können zugleich offen sein.
 *
 * Deshalb merkt sich der Editor zu jeder Frage die Eingabe, zu der sie gehört. Eine Absage schließt nur
 * deren Zelle und nimmt nur deren Wert zurück, wie es die Textengine tut
 * (word/Editor/CollaborativeEditing.js `OnCallback_AskLock`). Der Wert geht meist erst nach der Absage
 * hinaus: Die Frage nach der Sperre ging vor der nach dem Speichern hinaus. Lief schon ein Speichern, fragt
 * die Engine erst danach nach der Sperre, der Wert ist dann ohne sie gesendet und steht nicht mehr im
 * Verlauf: Hier gibt es nichts mehr zurückzunehmen, und welcher Wert gilt, entscheidet die Reihenfolge
 * beim Relay.
 *
 * Auch ein Ja kann zu spät kommen (#783): War die andere Person schon fertig, ist die Zelle beim Relay frei, und ihr
 * Wert trifft hier kurz vor dem Ja ein. Ins Blatt käme er erst mit dem nächsten Speichern, über den eigenen, und
 * danach ginge der eigene hinaus: beide sähen dauerhaft Verschiedenes. Nach einer Zelle, in der ein fremder Wert
 * wartet, fragt die Engine gar nicht erst (cell/model/CollaborativeEditing.js `_addCheckLock`), beim Ja sieht sie
 * aber nicht mehr nach. Der Editor tut es und behandelt es wie eine Absage, bei jeder Änderung, auch bei Entf.
 */

/** Ein Schritt im Verlauf; hier zählt nur, welcher es ist. */
type SheetStep = object;

type LockCallback = (isGranted: boolean) => void;

export type EditedWorkbook = {
  cellEditor: {
    readonly isOpened: boolean;
    /** Schließt die Zelle; mit `saveValue` kommt der Wert vorher ins Blatt (cell/view/CellEditorView.js). */
    close(saveValue?: boolean, callback?: (isClosed: boolean) => void): boolean | undefined;
  };
  /** Öffnet die aktive Zelle zum Schreiben. */
  _onEditCell(...args: unknown[]): void;
  collaborativeEditing: {
    /** Die vorgemerkten Sperren; die Engine leert die Liste mit der nächsten Frage. */
    m_arrCheckLocks: object[];
    /** Die fremde Sperre, die sich überschneidet; sie steht hier, bis die Änderung dazu im Blatt ist. */
    getLockIntersection(wanted: object, holder: number, onlySheet: boolean): object | false;
    /** Fragt das Relay nach den vorgemerkten Sperren (cell/model/CollaborativeEditing.js). */
    onEndCheckLock(callback?: LockCallback): void;
    /** Die Antwort darauf, auch „Timed out“ nach zehn Sekunden (common/docscoapi.js `askLock`). */
    onCallbackAskLock(result: { error?: unknown }, callback?: LockCallback): void;
  };
};

/** cell/model/History.js: Die Schritte bis `Index` gelten, die danach holt Redo zurück. */
export type SheetHistory = {
  Points: SheetStep[];
  readonly Index: number;
  workbook: {
    getActiveWs(): {
      getId(): unknown;
      getSelection(): { activeCell: { row: number; col: number } };
      /** cell/model/Workbook.js: der verbundene Bereich um eine Zelle. */
      getMergedByCell(row: number, col: number): { r1: number; c1: number } | null;
    };
    handlers: { trigger(event: string, ...args: unknown[]): unknown };
  };
  Create_NewPoint(...args: unknown[]): boolean;
  Undo(): void;
  Redo(): void;
  _sendCanUndoRedo(): void;
};

/** Eine geöffnete Zelle. */
type CellEdit = {
  cell: string;
  /** Der Schritt, mit dem ihr Wert ins Blatt kam. */
  step?: SheetStep | undefined;
  /** Abgelehnte Schritte derselben Zelle von vorher; der spätere trägt sie als alten Wert. */
  refused: SheetStep[];
};

/** In einem verbundenen Bereich hängt die aktive Zelle davon ab, woher man kommt; es zählt seine erste. */
const activeCell = (history: SheetHistory): string => {
  const sheet = history.workbook.getActiveWs();
  const { row, col } = sheet.getSelection().activeCell;
  const { r1, c1 } = sheet.getMergedByCell(row, col) ?? { r1: row, c1: col };
  return `${sheet.getId()} ${r1} ${c1}`;
};

/** common/docscoapi.js `_onGetLock`; ohne Antwort hat niemand abgelehnt, und der Wert bleibt. */
const isRefusal = ({ error }: { error?: unknown }): boolean =>
  typeof error === "string" && error.startsWith("Already locked");

/** Ein Ja, das nicht mehr gilt, im Wortlaut einer Absage. */
const TOO_LATE = { error: "Already locked by a change not applied yet" };

/** Damit springen Undo und Redo zu Blatt und Auswahl ihres Schritts (cell/model/History.js `UndoRedoEnd`). */
const JUMPS: ReadonlySet<string> = new Set(["showWorksheet", "setSelection", "setSelectionState"]);

/**
 * Führt `run` aus, und die Person bleibt, wo sie ist: Sonst überschriebe ihre nächste Eingabe den fremden
 * Wert, und während sie eine Formel schreibt, gibt es keine Auswahl, die sich setzen ließe
 * (cell/view/WorksheetView.js `cloneSelection`).
 */
const stayingHere = ({ workbook: { handlers } }: SheetHistory, run: () => void): void => {
  const { trigger } = handlers;
  handlers.trigger = (event, ...args) =>
    JUMPS.has(event) ? undefined : trigger.call(handlers, event, ...args);
  try {
    run();
  } finally {
    handlers.trigger = trigger;
  }
};

/** Nimmt einen Schritt heraus; die späteren gelten weiter. Ist er schon gesendet, steht er nicht mehr da. */
const removeStep = (history: SheetHistory, step: SheetStep): void => {
  const at = history.Points.indexOf(step);
  if (at === -1) return;
  const undone = history.Points.slice(at, history.Index + 1);
  stayingHere(history, () => {
    for (const _ of undone) history.Undo();
    history.Points.splice(at, 1);
    for (const _ of undone.slice(1)) history.Redo();
  });
  history._sendCanUndoRedo();
};

export const takeBackRefusedCells = (workbook: EditedWorkbook, history: SheetHistory): void => {
  const { collaborativeEditing: editing, _onEditCell: openCell } = workbook;
  const { onEndCheckLock: ask, onCallbackAskLock: answer } = editing;
  const { Create_NewPoint: addStep } = history;
  const { close: closeCell } = workbook.cellEditor;
  const asked = new Map<LockCallback, CellEdit>();
  const wanted = new WeakMap<LockCallback, object[]>();
  const state: Record<"opening" | "current" | "saving", CellEdit | null> = {
    opening: null,
    current: null,
    saving: null,
  };

  workbook._onEditCell = (...args) => {
    const edit: CellEdit = { cell: activeCell(history), refused: [] };
    state.opening = edit;
    openCell.apply(workbook, args);
    state.opening = null;
    if (workbook.cellEditor.isOpened) state.current = edit;
  };
  editing.onEndCheckLock = (callback) => {
    if (state.opening && callback) asked.set(callback, state.opening);
    // Bei Zellen, die auf ein anderes Blatt kommen, steht hier `true` (cell/view/WorksheetView.js `moveRangeHandle`).
    if (typeof callback === "function") wanted.set(callback, [...editing.m_arrCheckLocks]);
    ask.call(editing, callback);
  };
  // Der erste Schritt beim Schließen ist der Wert. Andere Schritte, etwa ein Entf, dessen Sperre erst jetzt
  // erlaubt ist, können kommen, während die Zelle offen ist. Eine ungültige Formel hält sie offen, dann
  // zählt der nächste Versuch.
  workbook.cellEditor.close = (...args) => {
    state.saving = workbook.cellEditor.isOpened ? state.current : null;
    if (state.saving) state.saving.step = undefined;
    const isClosed = closeCell.apply(workbook.cellEditor, args);
    state.saving = null;
    return isClosed;
  };
  history.Create_NewPoint = (...args) => {
    const isAdded = addStep.apply(history, args);
    if (isAdded && state.saving) state.saving.step ??= history.Points[history.Index];
    return isAdded;
  };
  const takeBack = ({ cell, step, refused }: CellEdit): void => {
    if (!step) return;
    const steps = [...refused, step];
    // Schrieb die Person noch einmal in dieselbe Zelle, entscheidet deren Antwort über beide Werte.
    const next = [...asked.values()].find((edit) => edit.cell === cell && edit.step);
    if (next) next.refused = steps;
    else for (const each of steps.reverse()) removeStep(history, each);
  };
  const isWaiting = (lock: object) => editing.getLockIntersection(lock, LOCKED_BY_OTHERS, false) !== false;
  editing.onCallbackAskLock = (relayed, callback) => {
    const edit = callback && asked.get(callback);
    if (callback) asked.delete(callback);
    const isTooLate = !relayed.error && Boolean(callback && wanted.get(callback)?.some(isWaiting));
    // Als Absage, damit die Engine die Sperre nicht als eigene einträgt: Ein Diagramm gäbe sie dann beim nächsten Versuch
    // frei. Beim Relay wird sie frei, sobald die Engine die wartende Änderung übernimmt (cell/api.js `_autoSaveInner`).
    const result = isTooLate ? TOO_LATE : relayed;
    // Eine Absage schlösse die Zelle, die gerade offen ist, auch wenn es schon eine andere ist.
    const isElsewhere = edit && result.error && !(edit === state.current && workbook.cellEditor.isOpened);
    answer.call(editing, result, isElsewhere ? undefined : callback);
    if (edit && isRefusal(result)) takeBack(edit);
  };
};
