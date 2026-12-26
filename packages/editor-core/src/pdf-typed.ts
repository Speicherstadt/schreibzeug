import type { PdfOpenForm } from "./pdf-form-types";
import { keepTypedInTextBox } from "./pdf-typed-text-box";
import type { PdfDocument } from "./pdf-types";

/** Setzt den Wert des Felds in seinen Text und den Cursor dorthin, wo weitergeschrieben wird. */
const showValue = (doc: PdfDocument, field: PdfOpenForm): void => {
  const { History, LocalHistory } = doc;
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

/** Ob im Feld etwas Getipptes steht, das nicht wieder ganz zurückgenommen ist. */
const hasTyped = ({ LocalHistory }: PdfDocument, field: PdfOpenForm): boolean =>
  // Ein Wort, das die Eingabemethode noch nicht bestätigt hat, steht erst nur im Verlauf.
  LocalHistory.Can_Undo() || (field.IsNeedCommit() && !LocalHistory.Can_Redo());

/**
 * Übernimmt, was im Feld einer entfernten Seite steht. Die Engine setzt den Text dabei nur in Feldern auf Seiten
 * des Dokuments (pdf/src/forms/text.js Commit, GetAllWidgets): Die anderen bekämen den Wert für die Datei, das
 * Feld bliebe bei ihnen leer.
 */
const commitRemoved = (doc: PdfDocument, field: PdfOpenForm): void => {
  // Dasselbe Feld kann auf mehreren Seiten stehen (pdf/src/forms/base/base.js).
  const everywhere = field.GetAllWidgets();
  const inDocument = doc.GetAllWidgets;
  doc.GetAllWidgets = (name) => {
    const sameName = everywhere.filter((widget) => widget.GetFullName() === name);
    return [...new Set([...inDocument.call(doc, name), ...sameName])];
  };
  try {
    doc.CommitField(field);
  } finally {
    doc.GetAllWidgets = inDocument;
  }
};

/**
 * Lässt stehen, was jemand gerade in ein Formularfeld tippt, wenn jemand anderes dessen Wert ändert (#514).
 * Die Engine ersetzte sonst den ganzen Text, Cursor und Verlauf des Felds bezogen sich aber weiter auf den
 * alten: Der Text war danach beschädigt, oder der Editor fiel aus.
 *
 * Der fremde Wert gilt trotzdem schon (pdf/src/forms/base/base.js SetParentValue): Er steht im Feld nach
 * Escape und sobald nichts Getipptes (mehr) darin steht. Sonst gilt beim Verlassen das Getippte, denn es
 * kommt zuletzt beim Relay an.
 */
const keepTypedInForm = (doc: PdfDocument): void => {
  const { CollaborativeEditing: together } = doc;
  /** Das Feld, in dem noch etwas anderes steht als sein Wert. */
  const state: { overtaken: PdfDocument["activeForm"] } = { overtaken: null };

  /** Zeigt den fremden Wert, sobald nichts Getipptes im Feld steht. */
  const showValueIfNothingTyped = () => {
    const field = doc.activeForm;
    if (!field || field !== state.overtaken) return;
    if (hasTyped(doc, field)) return;
    state.overtaken = null;
    // Kam nur derselbe Wert noch einmal, bleibt der Cursor, wo er ist.
    if (field.IsNeedCommit() || field.GetValue() !== field.GetParentValue()) showValue(doc, field);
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

  /**
   * Hat jemand anderes die Seite des offenen Felds entfernt, gilt das Getippte wie nach dem Verlassen: Kommt sie
   * zurück, steht es bei allen im Feld. Die Engine ließe es hier weg (pdf/src/document.js BlurActiveObject).
   */
  const leaveIfRemoved = (field: PdfOpenForm | null, isTyped: boolean) => {
    if (!field?.UpdateDisplayValue || field.IsUseInDocument()) return;
    if (isTyped) {
      // Das Entfernen ist eingespielt, das Feld aber noch gesperrt: Die Engine gibt es sonst erst mit dem nächsten
      // Senden frei (pdf/src/CollaborativeEditing.js Send_Changes) und nähme das Übernehmen zurück.
      together.Release_Locks();
      commitRemoved(doc, field);
    } else showValue(doc, field);
    doc.BlurActiveObject();
  };

  // Erst danach: Nach dem Einspielen setzt die Engine den Cursor wieder an seine alte Stelle
  // (common/CollaborativeEditingBase.js private_RestoreDocumentState). Läge sie hinter dem Ende eines
  // kürzeren Werts, fiele der Editor beim nächsten Zeichnen aus.
  const applyChanges = together.Apply_Changes;
  together.Apply_Changes = (done) => {
    const field = doc.activeForm;
    // Vorher: Ist die Seite weg, leert die Engine dabei den Verlauf des Felds (pdf/src/document.js
    // Load_DocumentStateAfterLoadChanges), und ein unbestätigtes Wort steht nur dort.
    const isTyped = field !== null && hasTyped(doc, field);
    applyChanges.call(together, done);
    const leave = () => leaveIfRemoved(field, isTyped);
    // Lädt noch ein Bild von den anderen, nimmt die Engine erst danach wieder etwas an.
    if (together.Get_GlobalLock()) together.m_aEndLoadCallbacks.push(leave);
    else leave();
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

/** Was jemand tippt, bleibt stehen, im Formularfeld wie im Textfeld auf der Seite. */
export const keepTyped = (doc: PdfDocument): void => {
  keepTypedInForm(doc);
  keepTypedInTextBox(doc);
};
