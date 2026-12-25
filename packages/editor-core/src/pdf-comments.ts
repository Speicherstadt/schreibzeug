import { commentEvents } from "./comment-state";
import type { CommentApi } from "./engine-types";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Die Kommentare eines PDFs. „Geändert“ meldet die Engine hier in zwei Fällen für einen, der nicht in
 * der Liste steht:
 * - Beim Rückgängig einer Notiz, nachdem sie entfernt ist, weil dann ihr Autor zurückgenommen wird
 *   (pdf/src/history/annotsChanges.js CChangesPDFAnnotUserId). Er bleibt weg.
 * - Bei einem Textfeld mit Kommentar aus einem angehängten PDF, bei den anderen und beim Wiederholen:
 *   Der Kommentar hängt als Antwort am Textfeld und kommt erst nach ihm (CChangesPDFAnnotReply; allein
 *   meldet pdf/src/document.js CheckComment ein Textfeld nicht). Er kommt in die Liste.
 * Der Unterschied: Im zweiten Fall steht die Anmerkung im PDF.
 */
export const pdfCommentEvents = (api: Pick<PdfEngineApi, "getPDFDoc">) => {
  const events = commentEvents();
  return {
    ...events,
    asc_onChangeCommentData: ((id, data) =>
      api.getPDFDoc().GetAnnotById(id)
        ? events.asc_onAddComment(id, data)
        : events.asc_onChangeCommentData(id, data)) satisfies typeof events.asc_onChangeCommentData,
  };
};

/**
 * Schreibt man zu einer ausgewählten Anmerkung, deren Text leer ist, trägt die Engine ihn dort ein, meldet
 * aber nichts: Das tut sie nur, wenn der Text vorher fehlte (pdf/src/annotations/base.js SetContents).
 * Deshalb meldet sie ihn hier noch einmal, sonst sähe der angenommene Kommentar wie ein abgelehnter aus.
 */
export const pdfCommentApi = (api: Pick<PdfEngineApi, "getPDFDoc">, calls: CommentApi): CommentApi => ({
  ...calls,
  asc_addComment: (data) => {
    const pdf = api.getPDFDoc();
    const annotation = pdf.mouseDownAnnot;
    const wasEmpty = annotation?.GetContents() === "";
    const id = calls.asc_addComment(data);
    if (annotation && wasEmpty && annotation.GetContents()) pdf.CheckComment(annotation);
    return id;
  },
});

/**
 * Dasselbe beim Wiederholen und bei den anderen: Auch dort setzt die Engine den Text erst nach dem Autor ein
 * und meldet ihn nicht (pdf/src/history/annotsChanges.js CChangesPDFAnnotContents). Der Kommentar stünde leer
 * in der Liste, und jede Antwort, die ihn ganz zurückschickt, löschte den Text.
 */
export const reportFilledComments = (win: PdfWindow, api: Pick<PdfEngineApi, "getPDFDoc">): void => {
  const { changesFactory, historyitem_Pdf_Annot_Contents } = win.AscDFH;
  const change = changesFactory[historyitem_Pdf_Annot_Contents]?.prototype;
  if (!change) return;
  const setValue = change.private_SetValue;
  change.private_SetValue = function (value) {
    const wasEmpty = this.Class.GetContents() === "";
    setValue.call(this, value);
    if (wasEmpty && value) api.getPDFDoc().CheckComment(this.Class);
  };
};
