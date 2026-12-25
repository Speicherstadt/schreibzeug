import type { PdfOpenForm } from "./pdf-form-types";
import type { PdfDocument } from "./pdf-types";

/** Ruft etwas auf, während ein Objekt der Engine statt seiner Methode `name` diese hat. */
export const withMethod = <Result>(
  target: object,
  name: string,
  method: () => void,
  run: () => Result,
): Result => {
  Object.defineProperty(target, name, { configurable: true, value: method });
  try {
    return run();
  } finally {
    Reflect.deleteProperty(target, name);
  }
};

/** Das Textfeld auf der Seite, das zum Tippen offen ist. */
export const openTextBox = ({ mouseDownAnnot: box }: Pick<PdfDocument, "mouseDownAnnot">) =>
  box?.IsFreeText() && box.IsInTextBox?.() ? box : null;

/** Worin jemand gerade tippt: wie die Engine dort einen neuen Wert zeigt und ob etwas zu übernehmen ist. */
type OpenText = {
  target: Pick<PdfOpenForm, "GetDocContent">;
  /** Die Funktion von `target`, mit der die Engine den ganzen Text ersetzt. */
  replaces: string;
  hasTyped: () => boolean;
  /** Die Engine vergisst es, wenn die andere Person eine Option wählt (pdf/src/forms/combobox.js SetCurIdxs). */
  keepForLeaving: () => void;
  showValue: () => void;
};

const openTextIn = (doc: PdfDocument): OpenText | null => {
  const { activeForm: field, LocalHistory } = doc;
  const box = openTextBox(doc);
  // Nur Text- und Kombifelder haben diese Funktion (pdf/src/forms/text.js).
  if (field?.IsInForm() && field.UpdateDisplayValue)
    return {
      target: field,
      replaces: "UpdateDisplayValue",
      hasTyped: () => field.IsNeedCommit(),
      keepForLeaving: () => field.SetNeedCommit(true),
      showValue: () => field.UndoNotAppliedChanges(),
    };
  // Ein Textfeld auf der Seite vergleicht beim Verlassen selbst (pdf/src/annotations/freeText.js Blur).
  if (box?.private_UpdateRichContent)
    return {
      target: box,
      replaces: "private_UpdateRichContent",
      hasTyped: () => LocalHistory.Can_Undo() || LocalHistory.Can_Redo(),
      keepForLeaving: () => {},
      showValue: () => box.private_UpdateRichContent?.(),
    };
  return null;
};

/**
 * Lässt stehen, was jemand gerade in ein Formularfeld (#514) oder ein Textfeld auf der Seite (#606) tippt,
 * wenn jemand anderes dessen Text ändert. Die Engine ersetzte sonst den ganzen Text, Cursor und Verlauf des
 * Felds bezogen sich aber weiter auf den alten: Der Text war danach beschädigt, oder der Editor fiel aus.
 *
 * Der fremde Wert gilt trotzdem schon: Er steht im Feld, sobald nichts Getipptes (mehr) darin ist, im
 * Formularfeld auch nach Escape. Sonst gilt beim Verlassen das Getippte, denn es kommt zuletzt beim Relay an.
 */
export const keepTyped = (doc: PdfDocument): void => {
  const { CollaborativeEditing: together, History, LocalHistory } = doc;
  /** Das Feld, in dem noch etwas anderes steht als sein Wert. */
  const state: { overtaken: object | null } = { overtaken: null };

  /** Zeigt den fremden Wert, sobald nichts Getipptes im Feld steht. */
  const showValueIfNothingTyped = () => {
    const open = openTextIn(doc);
    if (!open || open.target !== state.overtaken) return;
    if (open.hasTyped() && (LocalHistory.Can_Undo() || !LocalHistory.Can_Redo())) return;
    state.overtaken = null;
    // Leert den Verlauf des Felds: „Wiederholen“ passte nicht zum neuen Text.
    doc.SetGlobalHistory();
    History.TurnOff();
    open.showValue();
    // Die Engine ließe den Cursor am Anfang; wer weiterschreibt, meint das Ende.
    open.target.GetDocContent().MoveCursorToEndPos(false);
    History.TurnOn();
    doc.SetLocalHistory();
  };

  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    const open = openTextIn(doc);
    if (!open) return applyOthers.call(this);
    const { target, replaces } = open;
    const hasTyped = open.hasTyped();
    const overtake = () => {
      state.overtaken = target;
    };
    try {
      withMethod(target, replaces, overtake, () => applyOthers.call(this));
    } finally {
      if (hasTyped) open.keepForLeaving();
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

  const leave = doc.BlurActiveObject;
  doc.BlurActiveObject = () => {
    leave.call(doc);
    // Beim Verlassen gilt das Getippte: Öffnet jemand das Feld wieder, ist nichts mehr nachzuholen.
    state.overtaken = null;
    // Hat die andere Person das Textfeld gelöscht, schrieb die Engine weiter in dessen Verlauf
    // (pdf/src/document.js): Das nächste Textfeld kam bei den anderen nie an und fehlte in der Datei.
    doc.SetGlobalHistory();
  };
};

/**
 * Escape verlässt auch ein Textfeld auf der Seite. Die Engine nahm nur den Cursor weg (pdf/src/viewer.js
 * OnKeyDown): Was darin stand, war noch nicht übernommen, andere sahen ein leeres Textfeld, und schrieb
 * jemand hinein, war es weg (#606).
 */
export const leaveTextBoxOnEscape = (doc: PdfDocument): void => {
  const escapeForm = doc.EscapeForm;
  doc.EscapeForm = () => {
    if (openTextBox(doc)) doc.BlurActiveObject();
    escapeForm.call(doc);
  };
};
