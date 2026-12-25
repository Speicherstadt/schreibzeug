import type { PdfAnnotationInfo, PdfNoteTime } from "./pdf-note-types";
import type { PdfWindow } from "./pdf-types";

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
 * Zu jeder Anmerkung die oberste ihres Gesprächs, in der Reihenfolge, in der man es liest: jede Antwort
 * nach dem, worauf sie antwortet. Oben steht auch eine Antwort auf etwas, das die Engine nicht lädt, etwa
 * einen Dateianhang, und in einem Kreis die erste in der Datei. Ein Prüfstatus steht nie oben: Ihn
 * übergeht die Engine.
 */
const threadsOf = (infos: PdfAnnotationInfo[], isReview: (info: PdfAnnotationInfo) => boolean) => {
  const answers = new Map(infos.map((info) => [info.AP.i, [] as PdfAnnotationInfo[]]));
  for (const info of infos) if (info.RefTo != null) answers.get(info.RefTo)?.push(info);

  const topOf = new Map<PdfAnnotationInfo, PdfAnnotationInfo>();
  const follow = (start: PdfAnnotationInfo) => {
    const open: Array<[info: PdfAnnotationInfo, top: PdfAnnotationInfo]> = [[start, start]];
    while (open.length > 0) {
      const [info, top] = open.pop() as (typeof open)[number];
      if (topOf.has(info)) continue;
      topOf.set(info, top);
      // Dieselbe Anmerkung darf mehrfach in der Seite stehen; ihre Antworten zählen nur einmal.
      const next = answers.get(info.AP.i) ?? [];
      answers.set(info.AP.i, []);
      for (const answer of next.toReversed()) open.push([answer, isReview(top) ? answer : top]);
    }
  };
  for (const info of infos) if (info.RefTo == null || !answers.has(info.RefTo)) follow(info);
  for (const info of infos) follow(info);
  return topOf;
};

/**
 * Lässt weg, was die Engine zu einer Anmerkung abgelegt hat, wenn es kein JSON mehr ist: Sie liest es
 * ungeprüft (pdf/src/document.js ReadAnnotFromJSON) und bräche das Einlesen aller weiteren ab.
 */
const withReadableMeta = (info: PdfAnnotationInfo): PdfAnnotationInfo => {
  if (info.meta == null) return info;
  try {
    JSON.parse(info.meta);
    return info;
  } catch {
    return { ...info, meta: undefined };
  }
};

/**
 * Hängt jede Antwort an die oberste Anmerkung ihres Gesprächs und stellt sie hinter alle Anmerkungen; die
 * Engine sucht nur dort und nur unter denen davor (pdf/src/document.js private_AddAnnotsByInfo). In der
 * Datei bleibt der Bezug, wie er ist, solange niemand das Gespräch ändert.
 */
const findAnswered = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const pdf = AscPDF.CPDFDoc.prototype;
  const add = pdf.private_AddAnnotsByInfo;
  const { Text } = AscPDF.ANNOTATIONS_TYPES;
  const { Review } = AscPDF.TEXT_ANNOT_STATE_MODEL;
  // Ohne Bezug ist es eine gewöhnliche Notiz, die ihren Status selbst trägt.
  const isReview = (info: PdfAnnotationInfo) =>
    info.type === Text && info.StateModel === Review && info.RefTo != null;
  pdf.private_AddAnnotsByInfo = function (fromFile, firstPage) {
    const infos = fromFile.map(withReadableMeta);
    const topOf = threadsOf(infos, isReview);
    const isReply = (info: PdfAnnotationInfo) =>
      info.type === Text && !isReview(info) && topOf.get(info) !== info;
    const notes = infos
      .filter((info) => !isReply(info))
      .map((info) => (topOf.get(info) === info && !isReview(info) ? { ...info, RefTo: undefined } : info));
    const replies = [...topOf]
      .filter(([info]) => isReply(info))
      .map(([info, top]) => ({ ...info, RefTo: top.AP.i }));
    return add.call(this, [...notes, ...replies], firstPage);
  };
};

/**
 * Eine beantwortete Anmerkung ohne Text gilt als eine mit leerem Text, sonst scheitert die Engine an ihr
 * (pdf/src/annotations/base.js AddReply), und die Antwort stünde nirgends. Bei Textfeld und beschrifteter
 * Linie ist der Text keiner, sie brauchen das nicht. Auch eine Antwort ohne Text bekommt einen leeren:
 * Sonst fehlte sie in den Kommentardaten, und die nächste Änderung am Gespräch löschte sie. Ein Häkchen
 * („Marked“) ohne Text ist keine Antwort und bleibt ohne.
 */
const allowMissingText = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    if (answered.IsUseContentAsComment() && answered.GetContents() == null) answered.SetContents("");
    const isMark = reply.StateModel === AscPDF.TEXT_ANNOT_STATE_MODEL.Marked;
    readReply(answered, isMark ? reply : { ...reply, Contents: reply.Contents ?? "" });
  };
};

/** „D:“ und das Jahr, alles danach ist freiwillig (ISO 32000-1, 7.9.4). */
const PDF_DATE = /D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?([Z+-])?(\d\d)?'?(\d\d)?/;

/** Das Datum mit allen Angaben: Die Engine liest nur ganze, aus „+01'“ macht sie ein ungültiges. */
const wholeDate = (date = ""): string | null => {
  const parts = PDF_DATE.exec(date);
  if (!parts) return null;
  const [, year, month = "01", day = "01", ...rest] = parts;
  const [hour = "00", minute = "00", second = "00", sign = "Z", hours = "00", minutes = "00"] = rest;
  return `D:${year}${month}${day}${hour}${minute}${second}${sign}${hours}'${minutes}'`;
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
  const parseWhole = AscPDF.ParsePDFDate;
  const parseDate = (date: string | undefined) => {
    const whole = wholeDate(date);
    return whole === null ? null : parseWhole(whole);
  };
  AscPDF.ParsePDFDate = parseDate;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    AscPDF.ParsePDFDate = (date) => parseDate(date) ?? { getTime: () => undefined };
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
