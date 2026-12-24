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
 * Knopf deshalb aktiv, ohne etwas zu tun.
 *
 * Ein Formularfeld wird dafür geschlossen, wie die Engine es allein tut: Nimmt sie den Wert eines offenen
 * Felds zurück, steht der Cursor hinter dem Text, und der Fehler danach sperrt den Editor. Übernommen
 * wird dabei nichts, denn vom Getippten ist nichts übrig. Ein Textfeld bleibt offen; es zu verlassen
 * wäre selbst ein Schritt, und bis das Relay antwortet, ginge das „Rückgängig“ verloren.
 */
export const undoBehindField = (win: PdfWindow, doc: PdfDocument): void => {
  const undo = doc.DoUndo;
  /** Die Bedingungen von DoUndo für den Weg zu zweit, nur dass gerade ein Feld offen ist. */
  const onlySentStepsLeft = () => {
    const { CollaborativeEditing: together, History, LocalHistory } = doc;
    if (win.AscCommon.History !== LocalHistory || LocalHistory.Can_Undo() || History.Can_Undo()) return false;
    return !together.Get_GlobalLock() && !together.Is_SingleUser() && together.CanUndo();
  };
  doc.DoUndo = () => {
    if (onlySentStepsLeft()) {
      if (doc.activeForm) {
        doc.activeForm.SetNeedCommit(false);
        doc.BlurActiveObject();
      } else doc.SetGlobalHistory();
    }
    undo.call(doc);
  };
};

/**
 * Hält aus dem Verlauf eines offenen Felds heraus, was andere inzwischen ändern. Beim Einspielen setzt die
 * Engine nur den Verlauf des Dokuments aus (pdf/src/CollaborativeEditing.js Apply_Changes). Eine Änderung
 * an einem Kommentar hält sich dabei selbst noch einmal fest (pdf/src/annotations/base.js EditCommentData)
 * und kam so zum zuletzt Getippten: „Rückgängig“ nahm hier auch die Antwort der anderen Person zurück, und
 * das nächste Speichern ließ sie aus der Datei.
 */
export const recordOnlyOwnSteps = ({ CollaborativeEditing: together, LocalHistory }: PdfDocument): void => {
  const apply = together.Apply_Changes;
  together.Apply_Changes = (done) => {
    LocalHistory.TurnOff();
    try {
      apply.call(together, done);
    } finally {
      LocalHistory.TurnOn();
    }
  };
};
