import type { PdfChange } from "./pdf-form-types";
import type { PdfDocument, PdfWindow } from "./pdf-types";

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
 * bekam. Vor dem Senden spielt die Engine ein, was andere inzwischen gesendet haben (word/api.js
 * _onSaveCallbackInner), und das Relay lässt immer nur eine Person senden (apps/server
 * src/collab/save-lock.ts): Was hier noch nicht gesendet ist, steht im Protokoll also hinter allem, was
 * ankommt. Die Engine behält den eigenen Wert aber nur, solange kein anderes Feld offen ist, denn sie sucht
 * ihn im gerade benutzten Verlauf (common/CollaborativeEditingBase.js private_CollectOwnChanges), und unter
 * Optionen nie, weil jede ein eigenes Objekt ist (common/HistoryCommon.js CChangesBaseProperty.Merge). Sonst
 * setzte sie den fremden, und beide sahen dauerhaft Verschiedenes. Hier gilt der eigene danach wieder.
 */
export const keepRelayOrder = (win: PdfWindow, doc: PdfDocument): void => {
  const { CollaborativeEditing: together, History: history } = doc;
  const isFormValue = (change: PdfChange) =>
    change instanceof win.AscDFH.CChangesBaseProperty && change.Class?.IsForm?.() === true;
  // Der übernommene Wert, den ein Feld neben dem gezeigten Text führt (pdf/src/forms/base/base.js
  // SetParentValue, base/baselist.js SetParentCurIdxs).
  const committed = [
    win.AscDFH.historyitem_Pdf_Form_Parent_Value,
    win.AscDFH.historyitem_Pdf_List_Form_Parent_Cur_Idxs,
  ];
  /**
   * Den Text zu setzen ersetzte, was jemand inzwischen weiter ins Feld tippt; das gilt beim Verlassen.
   * Der übernommene Wert gehört nicht dazu: Escape holt ihn zurück, und das Verlassen vergleicht mit ihm.
   */
  const isTypedInto = ({ Class: field, Type }: PdfChange) =>
    field === doc.activeForm && doc.activeForm?.IsNeedCommit() && !committed.includes(Type);
  /** Was beim nächsten Speichern mitgeht (pdf/src/CollaborativeEditing.js Send_Changes). */
  const unsent = () =>
    history.Points.slice((history.SavedIndex ?? -1) + 1, history.Index + 1).flatMap(({ Items }) =>
      Items.map(({ Data }) => Data),
    );
  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    // Was zurückgenommen ist, zählte die Engine noch als eigene Änderung und ließ dafür die fremde
    // weg (common/CollaborativeEditingBase.js private_CollectOwnChanges, private_AddOverallChange).
    // Wiederholen lässt es sich danach ohnehin nicht mehr (Send_Changes).
    history.Clear_Redo();
    const own = unsent().filter((change) => isFormValue(change) && !isTypedInto(change));
    this.m_aChanges.push(...own.map((change) => ({ Apply_Data: () => change.Redo() })));
    const typedInto = doc.activeForm?.IsNeedCommit() ? doc.activeForm : null;
    applyOthers.call(this);
    // Eine fremde Auswahl gilt im Kombifeld als übernommen (pdf/src/forms/combobox.js SetCurIdxs). Beim
    // Verlassen bliebe dann hier stehen, was sonst niemand hat.
    typedInto?.SetNeedCommit(true);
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
    const wasChecked = this.IsChecked();
    if (value === this.GetExportValue()) this.SetChecked(true);
    else setValue.call(this, value);
    // Nur beim Ankreuzen: Kommt ein Kästchen hundertmal vor, bringt ein Klick für jedes eine Änderung mit.
    if (!wasChecked && this.IsChecked()) this.Commit2();
  };
};

/**
 * Ist eine Auswahl leer („Off“), ist auch keine Option mehr angekreuzt. Nimmt jemand das Kreuz bei „Ja“ weg,
 * während jemand anderes „Nein“ ankreuzt, sahen sonst alle „Nein“, und in der Datei stand nichts: Jede Option
 * hält ihr Kreuz selbst, die Datei bekommt den Wert der Auswahl (pdf/src/forms/base/basecheckbox.js Commit).
 */
export const uncheckEmptyChoice = ({ AscDFH }: Pick<PdfWindow, "AscDFH">): void => {
  const choice = AscDFH.changesFactory[AscDFH.historyitem_Pdf_Form_Parent_Value]?.prototype;
  if (!choice) return;
  const setValue = choice.private_SetValue;
  choice.private_SetValue = function (value) {
    setValue.call(this, value);
    if (value !== "Off") return;
    for (const widget of this.Class?.GetAllWidgets?.() ?? []) widget.SetChecked?.(false);
  };
};

/**
 * Wer ein Textfeld verlässt, ohne dass sich sein Wert geändert hat, sendet nichts, wie im Kombifeld
 * (pdf/src/forms/combobox.js Commit). Die Engine sendete den gezeigten Text, aber nicht den übernommenen
 * Wert (pdf/src/forms/text.js Commit). Änderte ihn jemand anderes im selben Moment, sahen danach alle den
 * alten Text, und in der Datei stand der neue Wert.
 */
export const commitOnlyChanges = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const field = AscPDF.CTextField.prototype;
  const commit = field.Commit;
  field.Commit = function () {
    if (this.GetValue() === (this.GetParentValue() ?? "")) this.SetNeedCommit(false);
    else commit.call(this);
  };
};

/** Was beim Laden der Engine an den Klassen der Felder zu ändern ist, damit alle dieselben Werte haben. */
export const keepFormValuesEqual = (win: PdfWindow): void => {
  keepOneOptionChecked(win);
  uncheckEmptyChoice(win);
  commitOnlyChanges(win);
};
