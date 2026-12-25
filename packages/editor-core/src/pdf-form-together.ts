import type { PdfChange } from "./pdf-form-types";
import { openTextBox, withMethod } from "./pdf-typed";
import type { PdfDocument, PdfWindow } from "./pdf-types";

/**
 * Formularfelder und Textfelder auf der Seite zu zweit ausfüllen, ohne auf das Relay zu warten.
 *
 * Für jede Taste im Feld, beim Verlassen und bei jedem Klick auf ein Kästchen fragte der PDF-Editor nach
 * der Sperre des Felds und nahm bis zur Antwort nichts an: Buchstaben und Klicks gingen verloren, und
 * was beim Verlassen des Felds verworfen wurde, sahen die anderen nie (#335, #499). Für den schnellen
 * Modus kennt die Engine eine Ausnahme (word/Editor/CollaborativeEditing.js OnEnd_CheckLock,
 * `isDontLockInFastMode`); der Texteditor nutzt sie beim Tippen, der PDF-Editor nicht. Hält jemand
 * anderes das Feld schon, etwa weil die Seite entfernt wird, lehnt die Engine weiterhin ab.
 */
export const fillFormsWithoutWaiting = (win: PdfWindow, doc: PdfDocument): void => {
  const { AscCommon, AscDFH } = win;
  // Tippen, Rücktaste und Entf (pdf/api.js asc_enterText, pdf/src/document.js DoAction). Was jemand
  // tippt, bleibt bis zum Verlassen des Felds im eigenen Browser (SetLocalHistory).
  const typing = [AscCommon.changestype_Drawing_Props, AscCommon.changestype_Delete];
  const isInField = () => doc.activeForm?.IsInForm() === true;
  // Ein Doppelklick öffnet ein Textfeld auf der Seite und fragte dafür auch: Die ersten Tasten gingen verloren.
  const isOpeningTextBox = () =>
    doc.mouseDownAnnot?.IsFreeText() === true && AscCommon.global_mouseEvent.ClickCount === 2;
  // `IsSelectionLocked` ruft diese auf; Enter im Textfeld auf der Seite nimmt sie direkt
  // (pdf/src/GraphicObjects.js checkSelectedObjectsAndCallback).
  const isSelectionLocked = doc.Document_Is_SelectionLocked;
  doc.Document_Is_SelectionLocked = function (type, data, ignoreCanEdit, objects, dontWait) {
    const isTyping = typing.includes(type);
    const isWithoutWaiting = dontWait || (isTyping && (isInField() || isOpeningTextBox()));
    const isLocked = () => isSelectionLocked.call(this, type, data, ignoreCanEdit, objects, isWithoutWaiting);
    // In einem Textfeld auf der Seite (#606) zählt auch nicht, ob jemand anderes es gerade verschiebt.
    const box = isTyping ? openTextBox(doc) : null;
    return box ? withMethod(box.Lock, "Check", () => {}, isLocked) : isLocked();
  };
  // Das Übernehmen (private_CheckActionLock); welchen Wert dann alle haben, regelt `keepRelayOrder`. Auch
  // Einfügen fragte erst danach, und wer das Feld bis zur Antwort verließ, behielt den Text für sich.
  const filling = [AscDFH.historydescription_Pdf_FieldCommit, AscDFH.historydescription_Pdf_ClickCheckbox];
  const endCheck = doc.EndSelectionLockCheck;
  doc.EndSelectionLockCheck = function (dontWait) {
    const action = this.GetActionDescription();
    const isPasting =
      action === AscDFH.historydescription_Document_PasteHotKey && (isInField() || openTextBox(doc) !== null);
    return endCheck.call(this, dontWait || isPasting || filling.includes(action));
  };
};

/**
 * Füllen zwei Personen dasselbe Feld im selben Moment aus, gilt bei allen der Wert, den das Relay zuletzt
 * bekam. Vor dem Senden spielt die Engine ein, was andere inzwischen gesendet haben (word/api.js
 * _onSaveCallbackInner), und das Relay lässt immer nur eine Person senden (apps/server
 * src/collab/save-lock.ts): Was hier noch nicht gesendet ist, steht im Protokoll also hinter allem, was
 * ankommt. Die Engine setzte trotzdem den fremden Wert, und beide sahen dauerhaft Verschiedenes. Hier
 * gilt der eigene danach wieder.
 */
export const keepRelayOrder = (win: PdfWindow, doc: PdfDocument): void => {
  const { CollaborativeEditing: together, History: history } = doc;
  const isValue = (change: PdfChange) =>
    change instanceof win.AscDFH.CChangesBaseProperty &&
    (change.Class?.IsForm?.() === true || change.Class?.IsFreeText?.() === true);
  /** Den Wert zu setzen ersetzte, was jemand inzwischen weiter ins Feld tippt; das gilt beim Verlassen. */
  const isTypedInto = ({ Class: field }: PdfChange) =>
    field === doc.activeForm && doc.activeForm?.IsNeedCommit();
  /** Was beim nächsten Speichern mitgeht (pdf/src/CollaborativeEditing.js Send_Changes). */
  const unsent = () =>
    history.Points.slice((history.SavedIndex ?? -1) + 1, history.Index + 1).flatMap(({ Items }) =>
      Items.map(({ Data }) => Data),
    );
  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    const own = unsent().filter((change) => isValue(change) && !isTypedInto(change));
    this.m_aChanges.push(...own.map((change) => ({ Apply_Data: () => change.Redo() })));
    applyOthers.call(this);
  };
};

/**
 * Von einer Auswahl bleibt nur eine Option angekreuzt, auch wenn zwei Personen im selben Moment
 * verschiedene anklicken. Jede sendet nur, was sich bei ihr geändert hat: ihre Option an, die vorher
 * angekreuzte aus. Nacheinander eingespielt wären beide an, und ein Klick darauf änderte nichts mehr.
 *
 * Sind die Exportwerte Zahlen, etwa eine Bewertung von 1 bis 3, hält die Engine sie beim Einspielen für
 * Stellen in der Liste der Werte (SetValue): Aus „1“ wurde „2“, und das Kreuz kam bei niemandem an.
 */
export const keepOneOptionChecked = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const option = AscPDF.CBaseCheckBoxField.prototype;
  const setValue = option.private_SetValue;
  option.private_SetValue = function (value) {
    if (value === this.GetExportValue()) this.SetChecked(true);
    else setValue.call(this, value);
    if (this.IsChecked()) this.Commit2();
  };
};
