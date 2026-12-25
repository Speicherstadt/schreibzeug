import type { PdfAnnotationInfo, PdfWindow } from "./pdf-types";

/** Ohne diese Angaben gäbe es keine Anmerkung an ihrem Platz, die man speichern kann. */
const NEEDED = ["type", "page", "rect", "AP"];

/**
 * Lässt von einer Anmerkung aus der Datei nur die eine Angabe weg, an der die Engine scheitert (#554). Sie
 * liest alle Anmerkungen nacheinander und hört beim ersten Fehler ganz auf (pdf/src/document.js
 * private_AddAnnotsByInfo): Dann fehlen auch alle anderen Kommentare. Bekannt sind Linienenden (`LE`) am
 * Vieleck, das es in ISO 32000-1 so nicht gibt (Tabelle 178; ReadAnnotFromJSON ruft SetLineStart trotzdem
 * auf), ein Link auf eine Seite, die fehlt (pdf/src/annotations/link.js SetActions), und ein Stempel, den die
 * Engine nachzeichnen will, aber nicht kennt (`OMetadata`, CreateStampRender).
 */
export const skipUnreadableDetails = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const read = AscPDF.ReadAnnotFromJSON;
  const attempt = (info: PdfAnnotationInfo, doc: unknown) => {
    try {
      return { annotation: read(info, doc) };
    } catch (error) {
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
