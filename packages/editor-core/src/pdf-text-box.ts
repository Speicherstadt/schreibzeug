import type { PdfWindow } from "./pdf-types";

/**
 * Der Text eines Textfelds zum Anmerken in `Contents` (ISO 32000-1, Table 164). Schreibzeug zeigt ihn aus `RC` und
 * `AP`; andere Programme lesen `Contents`, etwa für eine Liste der Kommentare.
 */

/**
 * Setzt den Text auch beim Einspielen, Zurücknehmen und Wiederholen. Bei Textfeldern und beschrifteten Linien
 * schreibt die Engine ihn an die Änderung statt an die Anmerkung (pdf/src/history/annotsChanges.js
 * CChangesPDFAnnotContents). Speicherte jemand anderes, fehlte er in der Datei; nach „Rückgängig“ stand er noch
 * darin (#612).
 */
export const setTextOfTextBoxes = ({ AscDFH }: Pick<PdfWindow, "AscDFH">): void => {
  const change = AscDFH.changesFactory[AscDFH.historyitem_Pdf_Annot_Contents]?.prototype;
  if (!change) return;
  const setValue = change.private_SetValue;
  change.private_SetValue = function (value) {
    setValue.call(this, value);
    if (this.Class?.IsUseContentAsComment?.() === false) this.Class._contents = value;
  };
};

/**
 * Trennt die Absätze mit CR, wie es für `Contents` gilt (12.5.6.2). Beim Verlassen setzt die Engine sie ohne etwas
 * dazwischen zusammen (pdf/src/annotations/freeText.js Blur): Aus „eins“ und „zwei“ wurde „einszwei“.
 */
export const keepLinesOfTextBoxes = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const textBox = AscPDF.CAnnotationFreeText.prototype;
  const blur = textBox.Blur;
  textBox.Blur = function () {
    const content = this.GetDocContent();
    const read = content.GetSelectedText;
    // Auch der letzte Absatz endet mit dem Zeichen.
    content.GetSelectedText = (clear, options) =>
      read.call(content, clear, { ...options, ParaSeparator: "\r" }).replace(/\r$/, "");
    try {
      blur.call(this);
    } finally {
      content.GetSelectedText = read;
    }
  };
};

/** Beides, sobald die Klassen der Engine da sind. */
export const keepTextOfTextBoxes = (win: PdfWindow): void => {
  setTextOfTextBoxes(win);
  keepLinesOfTextBoxes(win);
};
