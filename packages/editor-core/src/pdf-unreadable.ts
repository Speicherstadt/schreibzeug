import { keepHistory } from "./pdf-copy";
import type { PdfAnnotationInfo } from "./pdf-note-types";
import type { PdfWindow } from "./pdf-types";

/** Ohne diese Angaben gäbe es keine Anmerkung an ihrem Platz, die man speichern kann. */
const NEEDED = ["type", "page", "rect", "AP"];

/**
 * Lässt von einer Anmerkung aus der Datei nur die eine Angabe weg, an der die Engine scheitert (#554). Sie
 * liest alle Anmerkungen nacheinander und hört beim ersten Fehler ganz auf (pdf/src/document.js
 * private_AddAnnotsByInfo): Dann fehlen auch alle anderen Kommentare. Bekannt sind Linienenden (`LE`) am
 * Vieleck, das es in ISO 32000-1 so nicht gibt (Tabelle 178; ReadAnnotFromJSON ruft SetLineStart trotzdem
 * auf), und ein Link auf eine Seite, die fehlt (pdf/src/annotations/link.js SetActions); an manchen solchen Links
 * scheitert sie schon vorher, wenn sie die Anmerkungen aus der Datei holt, und die Liste bleibt leer. Bricht sie
 * ab, während der Verlauf aus ist, bliebe er aus, und nichts würde mehr gespeichert oder übertragen (pdf-copy.ts).
 */
export const skipUnreadableDetails = (win: PdfWindow): void => {
  const { AscPDF } = win;
  const read = AscPDF.ReadAnnotFromJSON;
  const attempt = (info: PdfAnnotationInfo, doc: unknown) => {
    const restoreHistory = keepHistory(win);
    try {
      return { annotation: read(info, doc) };
    } catch (error) {
      restoreHistory();
      return { error };
    }
  };
  AscPDF.ReadAnnotFromJSON = (info, doc) => {
    const whole = attempt(info, doc);
    if (!("error" in whole)) return whole.annotation;
    for (const detail of Object.keys(info).filter((key) => !NEEDED.includes(key))) {
      const rest = attempt({ ...info, [detail]: undefined }, doc);
      if (!("error" in rest)) return rest.annotation;
    }
    throw whole.error;
  };
};

/**
 * Liest auch einen Stempel ohne Aussehen, den die Engine nachzeichnen will (`isOO` in `OMetadata`), aber nicht
 * kann (pdf/src/document.js CreateStampRender): weil sie den Namen nicht kennt oder die Liste ihrer Stempel
 * nicht geladen hat (pdf/api.js loadStampsJSON). Er bleibt dann leer und gilt als Stempel mit Aussehen aus der
 * Datei: Sonst schriebe die Engine ihn beim nächsten Speichern mit leerem Aussehen (pdf/src/annotations/base.js
 * IsNeedWriteOnSave), und niemand zeichnete ihn mehr. Hier und nicht mit einem zweiten
 * Leseversuch: Jeder verschiebt die Kennungen der folgenden Anmerkungen, und lädt die Liste nur bei einer von
 * zwei Personen, kämen Antworten bei der anderen nicht an.
 */
export const readStampsWithoutDrawing = (win: PdfWindow): void => {
  const pdf = win.AscPDF.CPDFDoc.prototype;
  const stamps = win.AscPDF.CAnnotationStamp.prototype;
  const setDrawing = stamps.SetRenderStructure;
  stamps.SetRenderStructure = function (drawing) {
    setDrawing.call(this, drawing);
    // Gilt nur beim Einlesen, danach lässt die Engine es sein (pdf/src/annotations/stamp.js SetDrawFromStream).
    if (!drawing) this.SetDrawFromStream(true);
  };
  const draw = pdf.CreateStampRender;
  pdf.CreateStampRender = function (...stamp) {
    const restoreHistory = keepHistory(win);
    try {
      return draw.apply(this, stamp) ?? { m_aStack: [] };
    } catch {
      restoreHistory();
      return { m_aStack: [] };
    }
  };
};
