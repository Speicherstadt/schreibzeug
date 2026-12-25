import type { PdfChange } from "./pdf-form-types";
import type { PdfDocument, PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Formularfelder zu zweit ausfüllen, ohne auf das Relay zu warten.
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
  const isSelectionLocked = doc.IsSelectionLocked;
  doc.IsSelectionLocked = function (type, data, dontWait, ignoreCanEdit) {
    const isTyping = typing.includes(type) && isInField();
    return isSelectionLocked.call(this, type, data, dontWait || isTyping, ignoreCanEdit);
  };
  // Das Übernehmen (private_CheckActionLock); welchen Wert dann alle haben, regelt `keepRelayOrder`. Auch
  // Einfügen fragte erst danach, und wer das Feld bis zur Antwort verließ, behielt den Text für sich.
  const filling = [AscDFH.historydescription_Pdf_FieldCommit, AscDFH.historydescription_Pdf_ClickCheckbox];
  const endCheck = doc.EndSelectionLockCheck;
  doc.EndSelectionLockCheck = function (dontWait) {
    const action = this.GetActionDescription();
    const isPasting = action === AscDFH.historydescription_Document_PasteHotKey && isInField();
    return endCheck.call(this, dontWait || isPasting || filling.includes(action));
  };
};

/**
 * Füllen zwei Personen dasselbe Feld im selben Moment aus, gilt bei allen der Wert, den das Relay zuletzt
 * bekam. Die Engine setzt fremde Werte, sobald sie ankommen; ohne die Sperre stünde bei jeder der beiden
 * dauerhaft der Wert der anderen, denn im Protokoll des Relays kommt der eigene, der noch unterwegs ist,
 * erst danach. Hier gilt der eigene danach wieder. Die Reihenfolge ist aus der Verbindung ablesbar: Was vor
 * der Bestätigung (`unSaveLock`) ankommt, steht im Protokoll vor den eigenen Änderungen, was nach ihr
 * ankommt, dahinter (apps/server src/collab/session.ts saveChanges).
 */
export const keepRelayOrder = (win: PdfWindow, api: PdfEngineApi): void => {
  const doc = api.getPDFDoc();
  const { CollaborativeEditing: together, History: history } = doc;
  const state: { sent: PdfChange[] } = { sent: [] };
  const isFormValue = (change: PdfChange) =>
    change instanceof win.AscDFH.CChangesBaseProperty && change.Class?.IsForm?.() === true;
  /** Den Wert zu setzen ersetzte, was jemand inzwischen weiter ins Feld tippt; das gilt beim Verlassen. */
  const isTypedInto = ({ Class: field }: PdfChange) =>
    field === doc.activeForm && doc.activeForm?.IsNeedCommit();
  const setAgain = (changes: PdfChange[]) => {
    const values = changes.filter(isFormValue).map((value) => ({
      Apply_Data: () => {
        if (!isTypedInto(value)) value.Redo();
      },
    }));
    together.m_aChanges.push(...values);
  };
  /** Was beim nächsten Speichern mitgeht (pdf/src/CollaborativeEditing.js Send_Changes). */
  const unsent = () =>
    history.Points.slice((history.SavedIndex ?? -1) + 1, history.Index + 1).flatMap(({ Items }) =>
      Items.map(({ Data }) => Data),
    );

  const addOwn = together.CoHistory.AddOwnChanges;
  together.CoHistory.AddOwnChanges = function (changes, deleteIndex) {
    state.sent = changes;
    addOwn.call(this, changes, deleteIndex);
  };
  // „Rückgängig“ sendet selbst, ohne AddOwnChanges.
  const undoOwn = together.CoHistory.UndoOwnPoint;
  together.CoHistory.UndoOwnPoint = function () {
    state.sent = undoOwn.call(this);
    return state.sent;
  };
  const confirmed = api.CoAuthoringApi.callback_OnUnSaveLock;
  api.CoAuthoringApi.callback_OnUnSaveLock = function () {
    // Was schon da ist und noch nicht eingespielt, kam vor der Bestätigung.
    if (together.m_aChanges.length > 0) setAgain(state.sent);
    state.sent = [];
    confirmed.call(this);
  };
  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    setAgain([...state.sent, ...unsent()]);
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
