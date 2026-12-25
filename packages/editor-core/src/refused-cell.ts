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
 */

/** Ein Schritt im Verlauf; hier zählt nur, welcher es ist. */
type SheetStep = object;

type LockCallback = (isGranted: boolean) => void;

export type EditedWorkbook = {
  cellEditor: { readonly isOpened: boolean };
  /** Öffnet die aktive Zelle zum Schreiben. */
  _onEditCell(...args: unknown[]): void;
  collaborativeEditing: {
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
  workbook: { handlers: { trigger(event: string, ...args: unknown[]): unknown } };
  Create_NewPoint(...args: unknown[]): boolean;
  Undo(): void;
  Redo(): void;
  _sendCanUndoRedo(): void;
};

/** Eine geöffnete Zelle; `step`: der Schritt, mit dem ihr Wert ins Blatt kam. */
type CellEdit = { step?: SheetStep };

/** common/docscoapi.js `_onGetLock`; ohne Antwort hat niemand abgelehnt, und der Wert bleibt. */
const isRefusal = ({ error }: { error?: unknown }): boolean =>
  typeof error === "string" && error.startsWith("Already locked");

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
  const asked = new Map<LockCallback, CellEdit>();
  const state: { opening: CellEdit | null; current: CellEdit | null } = { opening: null, current: null };

  workbook._onEditCell = (...args) => {
    const edit: CellEdit = {};
    state.opening = edit;
    openCell.apply(workbook, args);
    state.opening = null;
    if (workbook.cellEditor.isOpened) state.current = edit;
  };
  editing.onEndCheckLock = (callback) => {
    if (state.opening && callback) asked.set(callback, state.opening);
    ask.call(editing, callback);
  };
  // Der Wert kommt ins Blatt, solange die Zelle noch offen ist (cell/view/CellEditorView.js `close`).
  history.Create_NewPoint = (...args) => {
    const isAdded = addStep.apply(history, args);
    const step = history.Points[history.Index];
    if (isAdded && step && state.current && workbook.cellEditor.isOpened) state.current.step ??= step;
    return isAdded;
  };
  editing.onCallbackAskLock = (result, callback) => {
    const edit = callback && asked.get(callback);
    if (callback) asked.delete(callback);
    // Eine Absage schlösse die Zelle, die gerade offen ist, auch wenn es schon eine andere ist.
    const isElsewhere = edit && result.error && !(edit === state.current && workbook.cellEditor.isOpened);
    answer.call(editing, result, isElsewhere ? undefined : callback);
    if (edit?.step && isRefusal(result)) removeStep(history, edit.step);
  };
};
