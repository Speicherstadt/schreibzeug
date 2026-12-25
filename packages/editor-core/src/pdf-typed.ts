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

  /** Zeigt den fremden Wert, sobald nichts Getipptes im Feld steht. */
  const showValueIfNothingTyped = () => {
    const field = doc.activeForm;
    if (!field || field !== state.overtaken) return;
    if (field.IsNeedCommit() && (LocalHistory.Can_Undo() || !LocalHistory.Can_Redo())) return;
    state.overtaken = null;
    // Leert den Verlauf des Felds: „Wiederholen“ passte nicht zum neuen Text.
    doc.SetGlobalHistory();
    History.TurnOff();
    field.UndoNotAppliedChanges();
    // Die Engine ließe den Cursor am Anfang; wer weiterschreibt, meint das Ende.
    field.GetDocContent().MoveCursorToEndPos(false);
    History.TurnOn();
    doc.SetLocalHistory();
  };

  // Damit ersetzt die Engine den Text; `SelectOption` hat nur das Kombifeld (pdf/src/forms/combobox.js
  // SetCurIdxs), Kästchen und Optionen haben keine davon.
  const replacing = ["UpdateDisplayValue", "SelectOption"] as const;
  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    const field = doc.activeForm;
    if (!field?.IsInForm()) return applyOthers.call(this);
    // Gilt eine Auswahl sofort (CommitOnSelChange), schließt `SelectOption` das offene Feld, auch ein anderes
    // und auch, wenn jemand anderes gewählt hat: Was darin getippt war, sahen die anderen nie.
    const closeField = doc.EnterDownActiveField;
    doc.EnterDownActiveField = () => {};
    const hasTyped = field.IsNeedCommit();
    const replaced = replacing.filter((name) => field[name]);
    for (const name of replaced)
      field[name] = () => {
        state.overtaken = field;
      };
    try {
      applyOthers.call(this);
    } finally {
      doc.EnterDownActiveField = closeField;
      for (const name of replaced) Reflect.deleteProperty(field, name);
      // Eine fremde Auswahl gilt im Kombifeld als übernommen (SetCurIdxs): Was getippt ist, bliebe hier.
      if (hasTyped) field.SetNeedCommit(true);
    }
  };

  // Erst danach: Nach dem Einspielen setzt die Engine den Cursor wieder an seine alte Stelle
  // (common/CollaborativeEditingBase.js private_RestoreDocumentState). Läge sie hinter dem Ende eines
  // kürzeren Werts, fiele der Editor beim nächsten Zeichnen aus.
  const applyChanges = together.Apply_Changes;
  together.Apply_Changes = (done) => {
    applyChanges.call(together, done);
    showValueIfNothingTyped();
  };

  const undo = doc.DoUndo;
  doc.DoUndo = () => {
    undo.call(doc);
    showValueIfNothingTyped();
  };

  // Beim Verlassen gilt das Getippte: Öffnet jemand das Feld wieder, ist nichts mehr nachzuholen.
  const leave = doc.BlurActiveObject;
  doc.BlurActiveObject = () => {
    leave.call(doc);
    state.overtaken = null;
  };
};
