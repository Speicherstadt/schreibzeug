import type { PdfWindow } from "./pdf-types";

/**
 * Lässt die Engine eine offene Notiz auch als offen melden. Sie antwortet dafür mit undefined statt
 * false (pdf/src/annotations/text.js GetAscCommentData), und beim Übertragen wird alles außer false zu
 * „wahr“ (common/Drawings/Metafile.js WriteBool). Mit jeder Antwort, die den ganzen Kommentar
 * zurückgibt, und mit jedem „Rückgängig“, für das sie sich den alten Stand selbst so merkt
 * (pdf/src/annotations/base.js EditCommentData), stand die Notiz bei den anderen als erledigt da (#345).
 */
export const reportOpenNotes = (win: PdfWindow): void => {
  const note = win.AscPDF.CAnnotationText.prototype;
  const read = note.GetAscCommentData;
  note.GetAscCommentData = function () {
    const data = read.call(this);
    data?.asc_putSolved(data.asc_getSolved() === true);
    return data;
  };
};
