import type { PdfOpenForm } from "./pdf-form-types";
import type { PdfDocument } from "./pdf-types";

/**
 * Lässt stehen, was jemand gerade in ein Formularfeld tippt, wenn jemand anderes dessen Wert ändert (#514).
 * Die Engine ersetzte sonst den ganzen Text, Cursor und Verlauf des Felds bezogen sich aber weiter auf den
 * alten: Der Text war danach beschädigt, oder der Editor fiel aus.
 *
 * Der fremde Wert gilt trotzdem schon (pdf/src/forms/base/base.js SetParentValue): Er steht im Feld nach
 * Escape und sobald nichts Getipptes (mehr) darin steht. Sonst gilt beim Verlassen das Getippte, denn es
 * kommt zuletzt beim Relay an.
 */
export const keepTyped = (doc: PdfDocument): void => {
  const { CollaborativeEditing: together, History, LocalHistory } = doc;
  /** Das Feld, in dem noch etwas anderes steht als sein Wert. */
  const state: { overtaken: PdfDocument["activeForm"] } = { overtaken: null };

  /** Setzt den Wert des Felds in seinen Text und den Cursor dorthin, wo weitergeschrieben wird. */
  const showValue = (field: PdfOpenForm) => {
    const isAllSelected = field.GetDocContent().IsSelectedAll();
    // Nach Enter oder Escape ist es der Verlauf des Dokuments. In den des Felds darf dann nichts mehr: Die
    // anderen bekämen es nicht.
    const isInFieldHistory = doc.GetHistory() === LocalHistory;
    // Leert den Verlauf des Felds: „Wiederholen“ passte nicht zum neuen Text.
    doc.SetGlobalHistory();
    History.TurnOff();
    field.UndoNotAppliedChanges();
    // Die Engine ließe den Cursor am Anfang. War alles markiert, ersetzt die nächste Taste auch den neuen Text.
    if (isAllSelected) field.GetDocContent().SelectAll();
    else field.GetDocContent().MoveCursorToEndPos(false);
    History.TurnOn();
    if (isInFieldHistory) doc.SetLocalHistory();
  };

  /** Zeigt den fremden Wert, sobald nichts Getipptes im Feld steht. */
  const showValueIfNothingTyped = () => {
    const field = doc.activeForm;
    if (!field || field !== state.overtaken) return;
    // Ein Wort, das die Eingabemethode noch nicht bestätigt hat, steht erst nur im Verlauf.
    const hasTyped = field.IsNeedCommit() || LocalHistory.Can_Undo();
    if (hasTyped && (LocalHistory.Can_Undo() || !LocalHistory.Can_Redo())) return;
    state.overtaken = null;
    // Kam nur derselbe Wert noch einmal, bleibt der Cursor, wo er ist.
    if (hasTyped || field.GetValue() !== field.GetParentValue()) showValue(field);
  };

  // Damit ersetzt die Engine den Text; im Kombifeld ruft SetCurIdxs auch `SelectOption` auf
  // (pdf/src/forms/combobox.js).
  const replacing = ["UpdateDisplayValue", "SelectOption"] as const;
  // Damit schließt sie das offene Feld, auch wenn jemand anderes eine Seite entfernt (pdf/src/document.js
  // RemovePage) oder eine Auswahl trifft, die sofort gilt (CommitOnSelChange), und sei es in einem anderen
  // Feld. Was dabei übernommen wird, bekommen die anderen nie: Beim Einspielen hält sie nichts fest.
  const closing = ["BlurActiveObject", "EnterDownActiveField"] as const;
  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    const field = doc.activeForm;
    // Nur Text- und Kombifelder haben `UpdateDisplayValue`. Ein Listenfeld hat zwar `SelectOption`, aber
    // nichts Getipptes (pdf/src/forms/listbox.js).
    if (!field?.IsInForm() || !field.UpdateDisplayValue) return applyOthers.call(this);
    const needsCommit = field.IsNeedCommit();
    const close = closing.map((name) => [name, doc[name]] as const);
    for (const name of closing) doc[name] = () => {};
    const replaced = replacing.filter((name) => field[name]);
    for (const name of replaced)
      field[name] = (shown: unknown) => {
        state.overtaken = field;
        // Diesen Text hält die Engine beim Verlassen für den vorigen: „Rückgängig“ zeigte sonst den von davor.
        if (typeof shown === "string" && !field._useDisplayValue) field._displayValue = shown;
      };
    try {
      applyOthers.call(this);
    } finally {
      for (const [name, method] of close) doc[name] = method;
      for (const name of replaced) Reflect.deleteProperty(field, name);
      // Eine fremde Auswahl gilt im Kombifeld als übernommen (SetCurIdxs): Was getippt ist, bliebe hier.
      if (needsCommit) field.SetNeedCommit(true);
    }
  };

  /** Ist die Seite des offenen Felds weg, gilt darin für alle der Wert, auch wenn sie zurückkommt. */
  const leaveIfRemoved = (field: PdfOpenForm | null) => {
    if (!field?.UpdateDisplayValue || field.IsUseInDocument()) return;
    showValue(field);
    doc.BlurActiveObject();
  };

  // Erst danach: Nach dem Einspielen setzt die Engine den Cursor wieder an seine alte Stelle
  // (common/CollaborativeEditingBase.js private_RestoreDocumentState). Läge sie hinter dem Ende eines
  // kürzeren Werts, fiele der Editor beim nächsten Zeichnen aus.
  const applyChanges = together.Apply_Changes;
  together.Apply_Changes = (done) => {
    const field = doc.activeForm;
    applyChanges.call(together, done);
    leaveIfRemoved(field);
    showValueIfNothingTyped();
  };

  const undo = doc.DoUndo;
  doc.DoUndo = () => {
    undo.call(doc);
    showValueIfNothingTyped();
  };

  const leave = doc.BlurActiveObject;
  doc.BlurActiveObject = () => {
    showValueIfNothingTyped();
    leave.call(doc);
    // Beim Verlassen gilt das Getippte: Öffnet jemand das Feld wieder, ist nichts mehr nachzuholen.
    state.overtaken = null;
    // Ist das Feld nicht mehr im Dokument, ließ die Engine dessen Verlauf offen: Was danach kam, bekam niemand.
    doc.SetGlobalHistory();
  };
};
