import { commentEvents } from "./comment-state";
import { waitForUnlock } from "./comment-wait";
import { type CommentAuthor, type CommentCommands, createCommentCommands } from "./comments";
import type { CommentApi } from "./engine-types";
import type { PdfClickedAnnotation } from "./pdf-annotation-types";
import { leaveThumbnails } from "./pdf-context-menu";
import { commentsOfDocument } from "./pdf-history";
import type { NotePage } from "./pdf-note-page";
import { newNoteEntry } from "./pdf-notes";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";
import type { Comment } from "./state";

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

/** Ob ein neuer Kommentar der erste dieser Form wird. Ein Link bekommt keinen (pdf-note-page.ts). */
const takesFirstComment = (annotation: PdfClickedAnnotation): boolean =>
  annotation.IsUseContentAsComment() && annotation.GetContents() == null && !annotation.IsLink();

/**
 * Der erste Kommentar an einer Form ist ihr Text. Hier entsteht er in einem Schritt wie eine Antwort: Die Engine
 * überträgt sonst Text, Person und Zeit einzeln (pdf/src/document.js AddComment), und von zwei gleichzeitigen blieb
 * nur einer (#635, pdf-comment-changes.ts).
 *
 * Schreibt man zu einer ausgewählten Anmerkung, deren Text leer ist, trägt die Engine ihn dort ein, meldet
 * aber nichts: Das tut sie nur, wenn der Text vorher fehlte (pdf/src/annotations/base.js SetContents).
 * Deshalb meldet sie ihn hier noch einmal, sonst sähe der angenommene Kommentar wie ein abgelehnter aus.
 */
export const pdfCommentApi = (api: Pick<PdfEngineApi, "getPDFDoc">, calls: CommentApi): CommentApi => ({
  ...calls,
  asc_addComment: (data) => {
    const pdf = api.getPDFDoc();
    const annotation = pdf.mouseDownAnnot;
    if (annotation && takesFirstComment(annotation)) {
      const id = annotation.GetId();
      data.asc_putUserData(id);
      data.asc_putQuoteText("");
      calls.asc_changeComment(id, data);
      return undefined;
    }
    const wasEmpty = annotation?.GetContents() === "";
    const id = calls.asc_addComment(data);
    if (annotation && wasEmpty && annotation.GetContents()) pdf.CheckComment(annotation);
    return id;
  },
  // Nach dem Sprung gilt die Seite, nicht mehr die Vorschau; das merkt die Engine nicht (pdf/src/document.js GoToAnnot).
  asc_selectComment: (id) => {
    leaveThumbnails(api);
    calls.asc_selectComment(id);
  },
});

export type PdfCommentCommands = CommentCommands & {
  /** Merkt sich die Seite, zu der die nächste Notiz gehört: diese, sonst die gelesene. */
  startNote: (page?: object) => void;
};

/** Die Kommentare des PDFs als Befehle; eine neue Notiz kommt auf die Seite, zu der sie begonnen wurde. */
export const createPdfComments = (
  win: PdfWindow,
  api: PdfEngineApi,
  notePage: NotePage,
  getComments: () => Comment[],
  author: CommentAuthor,
): PdfCommentCommands => ({
  ...createCommentCommands(
    pdfCommentApi(api, notePage.adding(commentsOfDocument(win, api))),
    getComments,
    author,
    () => newNoteEntry(win),
    Date.now,
    undefined,
    waitForUnlock(() => win.AscCommon.CollaborativeEditing),
  ),
  startNote: notePage.choose,
});
