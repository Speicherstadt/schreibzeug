import type { PdfOpenTextBox } from "./pdf-annotation-types";
import type { PdfDocument } from "./pdf-types";

/** Das Textfeld zum Anmerken, in das gerade getippt wird (pdf/src/annotations/freeText.js), oder null. */
export const openTextBox = ({ mouseDownAnnot: box }: Pick<PdfDocument, "mouseDownAnnot">) =>
  box?.IsFreeText() && box.IsInTextBox?.() ? (box as typeof box & PdfOpenTextBox) : null;

/** Zeigt den Text, der gilt; der Cursor steht danach, wo weitergeschrieben wird. */
const showText = ({ History }: PdfDocument, box: PdfOpenTextBox): void => {
  const content = box.GetDocContent();
  const isAllSelected = content.IsSelectedAll();
  // Leert den Verlauf des Textfelds: „Wiederholen“ passte nicht zum neuen Text.
  box.SetInTextBox(false);
  History.TurnOff();
  box.private_UpdateRichContent();
  History.TurnOn();
  if (isAllSelected) content.SelectAll();
  else content.MoveCursorToEndPos(false);
  box.SetInTextBox(true);
};

/**
 * Dasselbe wie `keepTyped` (pdf-typed.ts) für ein Textfeld auf der Seite (#606): Ändert oder löscht es jemand anderes,
 * während hier jemand hineintippt, ersetzte die Engine den Text, und Cursor und Verlauf passten nicht mehr dazu.
 *
 * Der fremde Text gilt trotzdem schon (pdf/src/history/annotsChanges.js CChangesPDFAnnotRC): Er steht im Textfeld,
 * sobald nichts Getipptes (mehr) darin steht. Sonst gilt beim Verlassen das Getippte.
 */
export const keepTypedInTextBox = (doc: PdfDocument): void => {
  const { CollaborativeEditing: together } = doc;
  /** Das Textfeld, in dem noch etwas anderes steht als sein Text. */
  const state: { overtaken: PdfOpenTextBox | null } = { overtaken: null };

  const showTextIfNothingTyped = () => {
    const box = openTextBox(doc);
    if (!box?.IsUseInDocument() || box !== state.overtaken || doc.LocalHistory.Can_Undo()) return;
    state.overtaken = null;
    showText(doc, box);
  };

  const applyOthers = together.Apply_OtherChanges;
  together.Apply_OtherChanges = function () {
    const box = openTextBox(doc);
    if (!box) return applyOthers.call(this);
    // Entfernt jemand eine Seite, verließe die Engine das Textfeld mitten im Einspielen, und die anderen
    // bekämen den Text nie.
    const leave = doc.BlurActiveObject;
    doc.BlurActiveObject = () => {};
    box.private_UpdateRichContent = () => {
      state.overtaken = box;
    };
    try {
      applyOthers.call(this);
    } finally {
      doc.BlurActiveObject = leave;
      Reflect.deleteProperty(box, "private_UpdateRichContent");
    }
  };

  /** Ist das Textfeld weg, gilt das Getippte wie nach dem Verlassen: Kommt es zurück, steht es bei allen darin. */
  const leaveIfRemoved = (box: PdfOpenTextBox, isTyped: boolean) => {
    if (box.IsUseInDocument()) return;
    if (!isTyped && state.overtaken === box) showText(doc, box);
    state.overtaken = null;
    box.Blur();
    doc.BlurActiveObject();
  };

  const applyChanges = together.Apply_Changes;
  together.Apply_Changes = (done) => {
    const box = openTextBox(doc);
    // Vorher: Ist es weg, leert die Engine dabei seinen Verlauf.
    const isTyped = doc.LocalHistory.Can_Undo();
    applyChanges.call(together, done);
    if (!box) return;
    const leave = () => leaveIfRemoved(box, isTyped);
    // Lädt noch ein Bild von den anderen, nimmt die Engine erst danach wieder etwas an.
    if (together.Get_GlobalLock()) together.m_aEndLoadCallbacks.push(leave);
    else leave();
    showTextIfNothingTyped();
  };

  const undo = doc.DoUndo;
  doc.DoUndo = () => {
    undo.call(doc);
    showTextIfNothingTyped();
  };

  const leave = doc.BlurActiveObject;
  doc.BlurActiveObject = () => {
    leave.call(doc);
    // Beim Verlassen gilt das Getippte: Öffnet jemand das Textfeld wieder, ist nichts mehr nachzuholen.
    state.overtaken = null;
  };
};
