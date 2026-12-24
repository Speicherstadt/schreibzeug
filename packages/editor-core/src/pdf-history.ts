import type { CommentApi } from "./engine-types";
import type { PdfDocument, PdfEngineApi, PdfWindow } from "./pdf-types";

/**
 * Die Aufrufe für Kommentare, auch während jemand in ein Feld schreibt. Solange ein Formular- oder
 * Textfeld offen ist, führt die Engine einen lokalen Verlauf (pdf/src/document.js SetLocalHistory), den
 * sie nicht an die anderen sendet: Eine Antwort, ein erledigter oder gelöschter Kommentar kam bei
 * ihnen nicht an und stand nach ihrem nächsten Speichern wieder da (#343). Beim Anlegen nimmt sie
 * selbst den Verlauf des Dokuments und danach wieder den vorigen (AddComment); hier geschieht das für
 * die beiden Aufrufe, bei denen sie es nicht tut (pdf/api.js asc_changeComment, asc_removeComment).
 * Das Feld vorher zu verlassen hilft nicht: Bis das Relay antwortet, verwirft sie dann den Aufruf.
 */
export const commentsOfDocument = (win: PdfWindow, api: PdfEngineApi): CommentApi => {
  const inDocument = (call: () => void) => {
    const { AscCommon } = win;
    const current = AscCommon.History;
    AscCommon.History = api.getPDFDoc().History;
    try {
      call();
    } finally {
      AscCommon.History = current;
    }
  };
  return {
    asc_addComment: (data) => api.asc_addComment(data),
    asc_changeComment: (id, data) => inDocument(() => api.asc_changeComment(id, data)),
    asc_removeComment: (id) => inDocument(() => api.asc_removeComment(id)),
    asc_selectComment: (id) => api.asc_selectComment(id),
  };
};

/**
 * „Rückgängig“ zu zweit, während ein Feld offen ist: erst das Getippte, dann die Schritte davor. Was
 * schon gesendet ist, steht nicht mehr im Verlauf des Dokuments, und die gesendeten Schritte nimmt die
 * Engine nur zurück, wenn sie in ihn schreibt (pdf/src/document.js DoUndo). Mit offenem Feld blieb der
 * Knopf deshalb aktiv, ohne etwas zu tun. Allein wechselt sie selbst dorthin (SetGlobalHistory).
 */
export const undoBehindField = (win: PdfWindow, doc: PdfDocument): void => {
  const undo = doc.DoUndo;
  doc.DoUndo = () => {
    const nothingTyped = win.AscCommon.History === doc.LocalHistory && !doc.LocalHistory.Can_Undo();
    if (nothingTyped && doc.CollaborativeEditing.CanUndo()) doc.SetGlobalHistory();
    undo.call(doc);
  };
};
