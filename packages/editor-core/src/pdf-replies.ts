import type { PdfAnnotationInfo, PdfNoteTime, PdfWindow } from "./pdf-types";

/**
 * Antworten in PDFs aus anderen Programmen (#344, ISO 32000-1, 12.5.2 und 12.5.6.2). Die Engine liest nur
 * die eigene Form: jede Antwort direkt an ihrer Anmerkung, nach ihr in der Datei, mit beiden
 * Datumsangaben. Fehlt etwas davon, bricht sie das Einlesen aller weiteren Anmerkungen ab und meldet
 * keinen Kommentar mehr, auch keinen neuen, oder sie übergeht die Antwort und löscht sie beim nächsten
 * Speichern aus der Datei (pdf/src/viewer.js Save).
 */
export const readForeignReplies = (win: Pick<PdfWindow, "AscPDF">): void => {
  findAnswered(win);
  allowMissingText(win);
  allowMissingDates(win);
};

/**
 * Hängt jede Antwort an die oberste Anmerkung ihres Gesprächs und stellt sie hinter alle Anmerkungen; die
 * Engine sucht nur dort und nur unter denen davor (pdf/src/document.js private_AddAnnotsByInfo). Worauf
 * eine antwortet, das die Engine nicht lädt, etwa ein Dateianhang, wird eine eigene Notiz. In der Datei
 * bleibt der Bezug, wie er ist, bis jemand das Gespräch ändert.
 */
const findAnswered = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const pdf = AscPDF.CPDFDoc.prototype;
  const add = pdf.private_AddAnnotsByInfo;
  const { Text } = AscPDF.ANNOTATIONS_TYPES;
  // Den Prüfstatus, den manche Programme als Antwort schreiben, übergeht die Engine mit Absicht.
  const { Review } = AscPDF.TEXT_ANNOT_STATE_MODEL;
  pdf.private_AddAnnotsByInfo = function (infos, firstPage) {
    const byIndex = new Map(infos.map((info) => [info.AP.i, info]));
    const topOf = (
      info: PdfAnnotationInfo,
      below = new Set<PdfAnnotationInfo>(),
    ): PdfAnnotationInfo | null => {
      if (info.RefTo == null) return info;
      const answered = byIndex.get(info.RefTo);
      return !answered || below.has(info) ? null : topOf(answered, below.add(info));
    };
    const notes: PdfAnnotationInfo[] = [];
    const replies: PdfAnnotationInfo[] = [];
    for (const info of infos) {
      if (info.RefTo == null || info.type !== Text || info.StateModel === Review) notes.push(info);
      else {
        const top = topOf(info);
        (top ? replies : notes).push({ ...info, RefTo: top?.AP.i });
      }
    }
    return add.call(this, [...notes, ...replies], firstPage);
  };
};

/**
 * Eine beantwortete Anmerkung ohne Text gilt als eine mit leerem Text, sonst scheitert die Engine an ihr
 * (pdf/src/annotations/base.js AddReply), und die Antwort stünde nirgends. Bei Textfeld und beschrifteter
 * Linie ist der Text keiner, sie brauchen das nicht.
 */
const allowMissingText = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    if (answered.IsUseContentAsComment() && answered.GetContents() == null) answered.SetContents("");
    readReply(answered, reply);
  };
};

/**
 * Ein Datum, das fehlt oder nicht zu lesen ist, bleibt leer, im Editor und in der Datei. Die Engine wertet
 * die Angaben einer Antwort ungeprüft aus (pdf/src/document.js ReadAnnotReplyJSON) und braucht das der
 * ersten Antwort an ein Textfeld als Text (pdf/src/annotations/freeText.js GetAscCommentData). Legt sie
 * Antworten aus den Kommentardaten neu an, kommt das fehlende als "" zurück oder, von Schreibzeug, als 0
 * (comments.ts); daraus schrieb sie ein ungültiges Datum oder den 1.1.1970.
 */
const allowMissingDates = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  const parseDate = AscPDF.ParsePDFDate;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    AscPDF.ParsePDFDate = (date) => (date ? parseDate(date) : null) ?? { getTime: () => undefined };
    try {
      readReply(answered, reply);
    } finally {
      AscPDF.ParsePDFDate = parseDate;
    }
  };

  const note = AscPDF.CAnnotationText.prototype;
  const { SetCreationDate, SetModDate, GetModDate } = note;
  const known = (time: PdfNoteTime) => (Number(time) === 0 ? undefined : time);
  note.SetCreationDate = function (time) {
    SetCreationDate.call(this, known(time));
  };
  note.SetModDate = function (time) {
    SetModDate.call(this, known(time));
  };
  note.GetModDate = function (forFile) {
    return GetModDate.call(this, forFile) ?? (forFile ? undefined : "");
  };
};
