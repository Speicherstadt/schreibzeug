import type { CommentApi } from "./engine-types";
import type { PdfDocument, PdfEngineApi, PdfWindow } from "./pdf-types";

/** Führt etwas im Verlauf des Dokuments aus und stellt danach den vorigen wieder her. */
const inDocumentHistory = (win: PdfWindow, doc: PdfDocument, call: () => void): void => {
  const { AscCommon } = win;
  const current = AscCommon.History;
  AscCommon.History = doc.History;
  try {
    call();
  } finally {
    AscCommon.History = current;
  }
};

/**
 * Die Aufrufe für Kommentare, auch während jemand in ein Feld schreibt. Solange ein Formular- oder
 * Textfeld offen ist, führt die Engine einen lokalen Verlauf (pdf/src/document.js SetLocalHistory), den
 * sie nicht an die anderen sendet: Eine Antwort, ein erledigter oder gelöschter Kommentar kam bei
 * ihnen nicht an und stand nach ihrem nächsten Speichern wieder da (#343). Beim Anlegen nimmt sie
 * selbst den Verlauf des Dokuments und danach wieder den vorigen (AddComment); hier geschieht das für
 * die beiden Aufrufe, bei denen sie es nicht tut (pdf/api.js asc_changeComment, asc_removeComment).
 * Ein Textfeld vorher zu verlassen hilft nicht: Bis das Relay antwortet, verwirft sie dann den Aufruf.
 */
export const commentsOfDocument = (win: PdfWindow, api: PdfEngineApi): CommentApi => {
  const inDocument = (call: () => void) => inDocumentHistory(win, api.getPDFDoc(), call);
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
 * Ein Formularfeld wird dafür geschlossen: Nimmt die Engine den Wert eines offenen Felds zurück, steht der
 * Cursor hinter dem Text, und der Fehler danach sperrt den Editor. Offen sein kann es auch, wenn sie schon
 * in den Verlauf des Dokuments schreibt; nach dem „Rückgängig“ einer Notiz lässt sie es offen. Übernommen
 * wird nichts, denn vom Getippten ist nichts übrig: Das Feld zeigt wieder seinen Wert, wie nach Escape
 * (EscapeForm), auch einen, den jemand anderes inzwischen hineingeschrieben hat. Ein Textfeld bleibt
 * offen; es zu verlassen wäre selbst ein Schritt, und bis das Relay antwortet, ginge das „Rückgängig“
 * verloren.
 *
 * Lehnt das Relay das Löschen eines Kommentars ab, nimmt die Engine ihren letzten Schritt zurück
 * (word/Editor/CollaborativeEditing.js OnCallback_AskLock). Der steht im Verlauf des Dokuments
 * (commentsOfDocument), nicht in dem des Felds.
 */
export const undoBehindField = (win: PdfWindow, doc: PdfDocument): void => {
  const undo = doc.DoUndo;
  const undoRefused = doc.Document_Undo;
  /** Die Bedingungen von DoUndo für den Weg zu zweit, nur dass ein Feld offen sein kann. */
  const onlySentStepsLeft = () => {
    const { CollaborativeEditing: together, History, LocalHistory } = doc;
    if (LocalHistory.Can_Undo() || History.Can_Undo()) return false;
    return !together.Get_GlobalLock() && !together.Is_SingleUser() && together.CanUndo();
  };
  doc.DoUndo = () => {
    if (onlySentStepsLeft()) {
      if (doc.activeForm) {
        if (doc.activeForm.IsNeedCommit()) doc.activeForm.UndoNotAppliedChanges();
        doc.BlurActiveObject();
      } else doc.SetGlobalHistory();
    }
    undo.call(doc);
  };
  doc.Document_Undo = () => {
    if (doc.GetActionDescription() !== win.AscDFH.historydescription_Pdf_RemoveComment)
      return undoRefused.call(doc);
    inDocumentHistory(win, doc, () => {
      undo.call(doc);
      doc.History.Clear_Redo();
    });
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

/**
 * Vergisst zu zweit das Zurückgenommene, bevor eingespielt wird, was andere geändert haben. Die Engine hält es
 * sonst für eigene, noch nicht gesendete Schritte (common/CollaborativeEditingBase.js private_CollectOwnChanges
 * nimmt den ganzen Verlauf, auch was hinter `Index` steht) und lässt von den anderen jede Änderung gleicher Art
 * weg, weil die eigene gewinne (private_AddOverallChange; common/HistoryCommon.js CChangesBaseProperty `Merge`).
 * Wer ein PDF angehängt und das zurückgenommen hatte, bekam so die Seite, die jemand danach anhängte, aber nicht
 * deren Inhalt, und beim nächsten Speichern fehlte sie in der Datei (#645). „Wiederholen“ verliert
 * dadurch nichts: Gleich nach dem Einspielen leert die Engine zu zweit ohnehin den ganzen Verlauf
 * (pdf/src/CollaborativeEditing.js Send_Changes).
 */
export const forgetUndoneSteps = (doc: PdfDocument): void => {
  const { CollaborativeEditing: together, History } = doc;
  const apply = together.Apply_Changes;
  together.Apply_Changes = (done) => {
    if (together.Have_OtherChanges()) {
      History.Clear_Redo();
      doc.Document_UpdateUndoRedoState();
    }
    apply.call(together, done);
  };
};

/**
 * Kommt jemand dazu, während hier ein Feld offen ist, sucht die Engine im Verlauf des Dokuments, was sie noch
 * zurückzunehmen hat. Sonst sucht sie im gerade benutzten, dem des Felds (common/apiBase.js `_unlockDocument`), und
 * findet nichts: Wer etwas Gesendetes zurückgenommen und gleich in ein Feld geklickt hatte, nahm es erst mit dem
 * nächsten Senden zurück. Wer dazukam, hatte es da schon und behielt es, die Datei nicht.
 */
export const joinInDocumentHistory = (
  win: PdfWindow,
  api: Pick<PdfEngineApi, "_unlockDocument" | "getPDFDoc">,
): void => {
  const unlock = api._unlockDocument;
  api._unlockDocument = (isWaiting) =>
    inDocumentHistory(win, api.getPDFDoc(), () => unlock.call(api, isWaiting));
};

/**
 * Verlässt das offene Feld, bevor etwas mit Seiten geschieht, eine Unterschrift dazukommt oder geschwärzt wird. Die
 * Engine legt den Schritt sonst in dessen Verlauf an (pdf/src/document.js StartAction), den niemand bekommt: Die
 * anderen und die Datei behielten die alten Seiten (#640), Unterschrift und Schwärzung sah nur, wer sie einfügte.
 * Beim Löschen, Einfügen und Verschieben verlässt sie das Feld ohnehin, aber erst mitten darin oder danach
 * (RemovePage; pdf/src/viewer.js navigateToPage, _paint). Das Getippte ist dann ein eigener Schritt davor: „Rückgängig“ nimmt zuerst den anderen
 * zurück, nicht einen Buchstaben.
 */
export const leaveFieldBefore = ({ AscDFH }: PdfWindow, doc: PdfDocument): void => {
  const leaving = [
    AscDFH.historydescription_Pdf_AddPage,
    AscDFH.historydescription_Pdf_RemovePage,
    AscDFH.historydescription_Pdf_MovePage,
    AscDFH.historydescription_Pdf_RotatePage,
    AscDFH.historydescription_Pdf_AddAnnot,
    AscDFH.historydescription_Pdf_Apply_Redact,
  ];
  const act = doc.DoAction;
  doc.DoAction = (action, description, ...rest) => {
    // Solange die Engine auf das Relay wartet, lehnt sie beides ab: Das Getippte ginge beim Verlassen verloren.
    const isWaiting = doc.CollaborativeEditing.Get_GlobalLock();
    if (leaving.includes(description) && !isWaiting) doc.BlurActiveObject();
    return act.call(doc, action, description, ...rest);
  };
};

/** Alles hier, in der Reihenfolge, in der es sich um die Engine legt. */
export const keepPdfHistory = (win: PdfWindow, api: PdfEngineApi): void => {
  undoBehindField(win, api.getPDFDoc());
  recordOnlyOwnSteps(api.getPDFDoc());
  forgetUndoneSteps(api.getPDFDoc());
  joinInDocumentHistory(win, api);
  leaveFieldBefore(win, api.getPDFDoc());
};
