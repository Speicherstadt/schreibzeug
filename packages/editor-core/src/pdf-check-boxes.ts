import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Leertaste und Eingabe haken ein Kästchen an und ab und wählen ein Optionsfeld, wie ein Klick (#587). Die
 * Engine nimmt die Leertaste nur als Text (common/text_input2.js onKeyDown), und die Eingabe wirkt nur einmal:
 * Danach gilt das Feld nicht mehr als offen (pdf/src/document.js EnterDownActiveField). Gesperrte Felder lässt
 * sie wie beim Klick in Ruhe (pdf/src/forms/base/basecheckbox.js onMouseUp).
 */
export const checkWithKeys = (
  win: Pick<PdfWindow, "AscPDF"> & Pick<Window, "addEventListener">,
  api: PdfEngineApi,
): void => {
  const doc = api.getPDFDoc();
  const { checkbox, radiobutton } = win.AscPDF.FIELD_TYPES;
  // Vor der Engine, die die Taste sonst selbst verarbeitet.
  win.addEventListener(
    "keydown",
    (event) => {
      const field = doc.activeForm;
      if (event.target !== api.getFocusElement() || !field) return;
      if (![checkbox, radiobutton].includes(field.GetType())) return;
      if (![" ", "Enter"].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) doc.OnMouseUpField(field);
    },
    true,
  );
};
