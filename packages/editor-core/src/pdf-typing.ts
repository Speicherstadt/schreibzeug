/** Ob im PDF gerade jemand schreibt oder nach einem Tipp schreiben kann. */

import type { PdfTool } from "./pdf-state";
import { isJustSaved } from "./pdf-stay";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/** Ob ein Textfeld zum Anmerken offen ist (pdf/src/annotations/freeText.js). */
const isInTextBox = (api: PdfEngineApi): boolean => {
  const { mouseDownAnnot } = api.getPDFDoc();
  return mouseDownAnnot?.IsFreeText() === true && mouseDownAnnot.IsInTextBox?.() === true;
};

/**
 * Ob gerade ein Text- oder Kombifeld ausgefüllt oder in ein Textfeld zum Anmerken getippt wird.
 * Speichern beendet das: `Save` des Renderers verlässt zuerst das Feld (pdf/src/viewer.js
 * CHtmlPage.Save → pdf/src/document.js BlurActiveObject → pdf/src/annotations/freeText.js Blur),
 * und die Tasten danach gehen ins Leere. Tippen ins Feld ändert auch nichts, worauf das Autosave
 * wartet: Der Wert bleibt im Feld, bis es verlassen wird. Kästchen, Knöpfe und Listen sind beim
 * Klick schon übernommen (pdf/src/document.js OnMouseUpField), bei ihnen schneidet Speichern nichts
 * ab, ebenso wenig in einem Feld, in das seit dem letzten Speichern niemand geschrieben hat
 * (pdf-stay.ts). Dieselben Zustände fragt die Engine ab, wenn sie Text markiert (CPDFDoc.SelectAll).
 */
export const isTyping = (win: PdfWindow, api: PdfEngineApi): boolean => {
  const { activeForm } = api.getPDFDoc();
  const { text, combobox } = win.AscPDF.FIELD_TYPES;
  const inForm =
    activeForm?.IsInForm() === true &&
    [text, combobox].includes(activeForm.GetType()) &&
    !isJustSaved(activeForm);
  return inForm || isInTextBox(api);
};

/**
 * Ob der letzte Tipp etwas zum Hineinschreiben getroffen hat: ein Formularfeld oder ein offenes
 * Textfeld. Beim Formularfeld zählt, was unter dem Finger liegt, nicht ob es schon offen ist: Nach
 * einem Kästchen oder während seine Schrift lädt, öffnet die Engine es erst nach der Berührung
 * (pdf/src/document.js OnMouseDown, canInteract und checkFieldFont). Ebenso verlässt sie ein Textfeld
 * erst danach, solange sie zeichnet; ein Tipp daneben zählt deshalb nicht. Mit einem Werkzeug zum
 * Malen oder Schwärzen öffnet sie keins.
 */
export const canWriteWhereTapped = (win: PdfWindow, api: PdfEngineApi, tool: PdfTool): boolean => {
  if (tool !== "select" && tool !== "hand") return false;
  const { Viewer, mouseDownAnnot } = api.getPDFDoc();
  const field = Viewer.getPageFieldByMouse();
  if (!field) return isInTextBox(api) && Viewer.getPageAnnotByMouse() === mouseDownAnnot;
  const { text, combobox } = win.AscPDF.FIELD_TYPES;
  const type = field.GetType();
  return !field.IsReadOnly() && (type === text || (type === combobox && field.IsEditable?.() === true));
};
