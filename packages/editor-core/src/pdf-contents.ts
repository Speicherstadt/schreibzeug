import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/** pdf/src/history/annotsChanges.js `CChangesPDFAnnotContents` */
export interface PdfContentsChange {
  Class: {
    /** Der Text selbst; `GetContents` liest bei einer Linie mit Beschriftung stattdessen diese. */
    _contents: string | undefined;
    /** Ob der Text ein Kommentar ist; nicht beim Textfeld und bei einer Linie mit Beschriftung. */
    IsUseContentAsComment(): boolean;
  };
  private_SetValue(value: string | undefined): void;
}

/**
 * Der Text einer Anmerkung beim Rückgängig, beim Wiederholen und bei den anderen; die Engine setzt ihn dort
 * auf einem eigenen Weg (pdf/src/history/annotsChanges.js CChangesPDFAnnotContents) mit zwei Lücken:
 * - Auch hier meldet sie einen Kommentar nicht, dessen Text leer war. Er stünde leer in der Liste, und jede
 *   Antwort, die ihn ganz zurückschickt, löschte den Text (#542).
 * - Beim Textfeld und bei einer Linie mit Beschriftung schreibt sie den Text an die Änderung statt an die
 *   Anmerkung. Beim Textfeld fehlte er in der Datei, sobald die andere Person speichert, und nach dem
 *   Rückgängig stand dort noch der alte (#612). Bei der Linie schreibt die Engine die Beschriftung selbst in
 *   die Datei (pdf/src/annotations/line.js GetContents); betroffen ist sie nur, wenn die leer ist.
 */
export const completeContents = (win: PdfWindow, api: Pick<PdfEngineApi, "getPDFDoc">): void => {
  const { changesFactory, historyitem_Pdf_Annot_Contents } = win.AscDFH;
  const change = changesFactory[historyitem_Pdf_Annot_Contents]?.prototype;
  if (!change) return;
  const setValue = change.private_SetValue;
  change.private_SetValue = function (value) {
    const annotation = this.Class;
    const wasEmpty = annotation._contents === "";
    setValue.call(this, value);
    if (!annotation.IsUseContentAsComment()) annotation._contents = value;
    else if (wasEmpty && value) api.getPDFDoc().CheckComment(annotation);
  };
};
