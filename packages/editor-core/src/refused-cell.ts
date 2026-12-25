/**
 * Zu zweit öffnet die Engine eine Zelle, ohne auf die Sperre vom Relay zu warten. Lehnt es ab, schließt
 * sie die Zelle und verwirft den Text (cell/view/WorkbookView.js `_onEditCell`, `editLockCallback`). War
 * Enter schneller, steht der Wert aber schon im Blatt und bliebe dort: beide sähen dauerhaft
 * Verschiedenes (#390). Die Engine hat dafür eine Bremse, ruft sie aber nie auf
 * (cell/model/CollaborativeEditing.js `onStartEditCell`), und mit ihr ginge Enter verloren.
 *
 * Deshalb nimmt der Editor den Wert mit der Absage zurück, wie es die Textengine tut
 * (word/Editor/CollaborativeEditing.js `OnCallback_AskLock`). Er geht meist erst nach der Absage hinaus:
 * Die Frage nach der Sperre ging vor der nach dem Speichern hinaus. Lief schon ein Speichern, fragt die
 * Engine erst danach nach der Sperre, der Wert ist dann ohne sie gesendet und der Verlauf leer: Hier gibt
 * es nichts mehr zurückzunehmen, und welcher Wert gilt, entscheidet die Reihenfolge beim Relay.
 */

/** Ein Schritt im Verlauf; `Undo` stellt danach Blatt und Auswahl von vor dem Schritt wieder her. */
type SheetStep = { SelectRange: unknown; UndoSheetId: unknown };

export type EditedWorkbook = {
  /** Öffnet die aktive Zelle zum Schreiben. */
  _onEditCell(...args: unknown[]): void;
  collaborativeEditing: {
    /** Ob die Engine auf die Antwort zu einer Sperre wartet. */
    getGlobalLock(): boolean;
    /** Die Antwort zu einer Sperre, auch „Timed out“ nach zehn Sekunden (common/docscoapi.js `askLock`). */
    onCallbackAskLock(result: { error?: unknown }, ...rest: unknown[]): void;
    /** Die Zelle, die sich öffnete, wird geschlossen: abgelehnt oder ohne Antwort. */
    onStopEditCell(): void;
  };
};

/** cell/model/History.js: Die Schritte bis `Index` gelten. */
export type SheetHistory = {
  Points: SheetStep[];
  readonly Index: number;
  workbook: { getActiveWs(): { getId(): unknown; getSelection(): { getLast(): unknown } } };
  Undo(): void;
  Clear_Redo(): void;
};

/** common/docscoapi.js `_onGetLock`; ohne Antwort hat niemand abgelehnt, und der Wert bleibt. */
const isRefusal = ({ error }: { error?: unknown }): boolean =>
  typeof error === "string" && error.startsWith("Already locked");

/** Nimmt einen Schritt zurück und lässt die Person, wo sie inzwischen ist. */
const takeBack = (history: SheetHistory, step: SheetStep): void => {
  const sheet = history.workbook.getActiveWs();
  step.SelectRange = sheet.getSelection().getLast();
  step.UndoSheetId = sheet.getId();
  history.Undo();
  history.Clear_Redo();
};

export const takeBackRefusedCells = (workbook: EditedWorkbook, history: SheetHistory): void => {
  const { collaborativeEditing: editing } = workbook;
  const { _onEditCell: openCell } = workbook;
  const { onCallbackAskLock: answerLock, onStopEditCell: stopEditing } = editing;
  const state = { known: new Set<SheetStep>(), isRefused: false };
  workbook._onEditCell = (...args) => {
    // Solange sie wartet, öffnet die Engine keine weitere Zelle; eine bekannte Sperre lehnt sie sofort ab.
    if (!editing.getGlobalLock()) state.known = new Set(history.Points);
    openCell.apply(workbook, args);
  };
  editing.onCallbackAskLock = (result, ...rest) => {
    state.isRefused = isRefusal(result);
    answerLock.call(editing, result, ...rest);
    state.isRefused = false;
  };
  editing.onStopEditCell = () => {
    stopEditing.call(editing);
    const step = history.Points[history.Index];
    if (state.isRefused && step && !state.known.has(step)) takeBack(history, step);
  };
};
