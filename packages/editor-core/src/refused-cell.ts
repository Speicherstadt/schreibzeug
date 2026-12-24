/**
 * Zu zweit öffnet die Engine eine Zelle, ohne auf die Sperre vom Relay zu warten. Lehnt es ab, schließt
 * sie die Zelle und verwirft den Text (cell/view/WorkbookView.js `_onEditCell`, `editLockCallback`). War
 * Enter schneller, steht der Wert aber schon im Blatt und bliebe dort: beide sähen dauerhaft
 * Verschiedenes (#390). Die Engine hat dafür eine Bremse, ruft sie aber nie auf
 * (cell/model/CollaborativeEditing.js `onStartEditCell`), und mit ihr ginge Enter verloren.
 *
 * Deshalb nimmt der Editor den Wert mit der Absage zurück, wie es die Textengine tut
 * (word/Editor/CollaborativeEditing.js `OnCallback_AskLock`). Bis zur Antwort lässt die Engine keine
 * weitere Änderung zu, der letzte Schritt im Verlauf ist also dieser Wert. Gesendet ist er meist noch
 * nicht: Die Frage nach der Sperre ging vor der nach dem Speichern hinaus. Lief schon ein Speichern, fragt
 * die Engine erst danach nach der Sperre, der Verlauf ist dann leer, und der Wert gilt.
 */

export type EditedWorkbook = {
  /** Öffnet die aktive Zelle zum Schreiben. */
  _onEditCell(...args: unknown[]): void;
  collaborativeEditing: {
    /** Ob die Engine auf die Antwort zu einer Sperre wartet. */
    getGlobalLock(): boolean;
    /** Ruft die Engine nur, wenn die Sperre für die Zelle abgelehnt ist. */
    onStopEditCell(): void;
  };
};

/** common/History.js in cell/: Die Schritte bis `Index` gelten. */
export type SheetHistory = {
  Points: readonly unknown[];
  readonly Index: number;
  Undo(): void;
  Clear_Redo(): void;
};

const lastStep = ({ Points, Index }: SheetHistory): unknown => Points[Index];

export const takeBackRefusedCells = (workbook: EditedWorkbook, history: SheetHistory): void => {
  const { collaborativeEditing: editing } = workbook;
  const openCell = workbook._onEditCell;
  const stopEditing = editing.onStopEditCell;
  const before: { step: unknown } = { step: undefined };
  workbook._onEditCell = (...args) => {
    // Solange sie wartet, öffnet die Engine keine weitere Zelle; eine bekannte Sperre lehnt sie sofort ab.
    if (!editing.getGlobalLock()) before.step = lastStep(history);
    openCell.apply(workbook, args);
  };
  editing.onStopEditCell = () => {
    stopEditing.call(editing);
    const step = lastStep(history);
    if (step === undefined || step === before.step) return;
    history.Undo();
    history.Clear_Redo();
  };
};
