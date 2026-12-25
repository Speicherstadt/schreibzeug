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

/** pdf/src/annotations/freeText.js `CAnnotationFreeText` */
export interface PdfTextBox {
  GetContents(): string | undefined;
  /** Der Text zum Tippen (word/Editor/DocumentContent.js). */
  GetDocContent(): { GetSelectedText(clear: boolean, options: { ParaSeparator: string }): string };
  /** Verlässt das Textfeld und trägt ein, was darin steht. */
  Blur(): void;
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

/** Zeilenumbrüche, wie sie Programme in den Text einer Anmerkung schreiben. */
const withSameBreaks = (text: string | undefined) => text?.replace(/\r\n|\n/g, "\r");

/**
 * Lässt die Engine die Zeilen eines Textfelds in `Contents` trennen, mit CR wie in `RC`. Verlässt man es,
 * liest sie den Text ohne Umbrüche (pdf/src/annotations/freeText.js Blur): Aus zwei Zeilen wurde ein Wort,
 * auch in Dateien aus anderen Programmen. Trennt so eine Datei anders, bleibt es dabei, solange der Text
 * derselbe ist; sonst wäre schon das Verlassen eine Änderung.
 */
export const keepLines = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const textBox = AscPDF.CAnnotationFreeText.prototype;
  const blur = textBox.Blur;
  textBox.Blur = function () {
    const content = this.GetDocContent();
    const read = content.GetSelectedText;
    content.GetSelectedText = (clear, options) => {
      // Auch hinter dem letzten Absatz steht einer.
      const text = read.call(content, clear, { ...options, ParaSeparator: "\r" }).replace(/\r$/, "");
      const before = this.GetContents();
      return before !== undefined && withSameBreaks(before) === text ? before : text;
    };
    try {
      blur.call(this);
    } finally {
      content.GetSelectedText = read;
    }
  };
};
