import type { PdfWindow } from "./pdf-types";

/**
 * Lässt die Engine auch Antworten lesen, denen etwas fehlt, das freiwillig ist (ISO 32000-1, Tabellen
 * 164 und 170). Sie wertet beide Datumsangaben einer Antwort ungeprüft aus (pdf/src/document.js
 * ReadAnnotReplyJSON) und braucht den Text der beantworteten Anmerkung (pdf/src/annotations/base.js
 * AddReply). Der Fehler brach das Einlesen aller weiteren Anmerkungen ab, und die Engine meldete
 * keinen Kommentar mehr, auch keinen neuen (#344).
 *
 * - Ein Datum, das fehlt oder nicht zu lesen ist, bleibt leer, wie sie es bei Notizen selbst hält. Nur
 *   die Antwort an ein Textfeld oder eine beschriftete Linie braucht eins (pdf/src/annotations/
 *   freeText.js GetAscCommentData): Sie bekommt 0, das Schreibzeug nicht anzeigt.
 * - Eine beantwortete Anmerkung ohne Text gilt als eine mit leerem Text, sonst stünde die Antwort
 *   nirgends. In die Datei kommt beides erst, wenn jemand die Anmerkung ändert.
 */
export const readIncompleteReplies = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const readReply = AscPDF.ReadAnnotReplyJSON;
  const parseDate = AscPDF.ParsePDFDate;
  AscPDF.ReadAnnotReplyJSON = (answered, reply) => {
    const showsText = !answered.IsUseContentAsComment();
    if (!showsText && answered.GetContents() == null) answered.SetContents("");
    const noDate = { getTime: () => (showsText ? 0 : undefined) };
    AscPDF.ParsePDFDate = (date) => (date ? parseDate(date) : null) ?? noDate;
    try {
      readReply(answered, reply);
    } finally {
      AscPDF.ParsePDFDate = parseDate;
    }
  };
};
