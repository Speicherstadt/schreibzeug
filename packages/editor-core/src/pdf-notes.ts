import type { PdfAnswer, PdfAnsweredKind, PdfWindow } from "./pdf-types";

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

/** Die Anmerkungen, an denen ein Kommentar hängen kann, außer der Notiz selbst; Base für Markierungen. */
const ANSWERED: PdfAnsweredKind[] = [
  "Base",
  "FreeText",
  "Line",
  "Square",
  "Circle",
  "Ink",
  "Polygon",
  "PolyLine",
  "Stamp",
];

/**
 * Meldet auch einen Kommentar an Textfeld, Markierung oder Form als erledigt. Die Engine schreibt den
 * Stand dann in jede Antwort, liest ihn beim Öffnen aber nicht und meldet immer „offen“
 * (pdf/src/annotations/base.js EditCommentData und GetAscCommentData, freeText.js, line.js;
 * pdf/src/document.js ReadAnnotReplyJSON): Nach dem nächsten Öffnen war er wieder offen (#405).
 */
export const reportResolvedAnswers = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    readReply(answered, reply);
    if (reply.State != null) answered.GetReplies().at(-1)?.SetState(reply.State);
  };

  const { Accepted, Completed } = AscPDF.TEXT_ANNOT_STATE;
  const isResolved = (answer: PdfAnswer | undefined) =>
    answer !== undefined && [Accepted, Completed].includes(answer.GetState() ?? -1);
  // Formen und Textfelder haben eine Kopie der Methoden, keine geerbten (Object.assign in square.js usw.).
  for (const kind of ANSWERED) {
    const { prototype } = AscPDF[`CAnnotation${kind}`];
    const read = prototype.GetAscCommentData;
    prototype.GetAscCommentData = function () {
      const data = read.call(this);
      data?.asc_putSolved(isResolved(this.GetReplies()[0]));
      return data;
    };
  }
};

/**
 * Schreibt auch „wieder offen“ in die Datei. Die Engine setzt dafür „Unknown“, und das lässt x2t beim
 * Speichern weg: In der Datei blieb „Accepted“ stehen, und nach dem nächsten Öffnen war die Notiz wieder
 * erledigt (#405). „None“ steht für dasselbe und kommt an (ISO 32000-1, Tabelle 171). Eine Notiz, die nie
 * einen Stand hatte, bekommt auch keinen.
 */
export const saveReopenedNotes = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const note = AscPDF.CAnnotationText.prototype;
  const { None, Unknown } = AscPDF.TEXT_ANNOT_STATE;
  const setState = note.SetState;
  note.SetState = function (state) {
    setState.call(this, state === Unknown && this.GetState() != null ? None : state);
  };
};

/**
 * Reiht eine neue Antwort hinter die vorhandenen, auch an Textfeld und beschrifteter Linie. Dort ist der
 * Kommentar selbst die erste Antwort, die Engine zählt ihn beim Einfügen aber nicht mit
 * (pdf/src/annotations/base.js EditCommentData, AddReplyByCommentData): Die neue Antwort stand vor der
 * letzten (#405).
 */
export const addAnswersLast = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  for (const { prototype } of [AscPDF.CAnnotationFreeText, AscPDF.CAnnotationLine]) {
    const add = prototype.AddReplyByCommentData;
    prototype.AddReplyByCommentData = function (data, index) {
      const isCounted = index === undefined || this.IsUseContentAsComment();
      add.call(this, data, isCounted ? index : index + 1);
    };
  }
};
