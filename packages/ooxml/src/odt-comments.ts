import { strFromU8, unzipSync } from "fflate";
import { withParts } from "./repack";

/*
 * x2t schreibt die Kopf- und Fußzeile einer .odt in mehrere Seitenvorlagen, einen Kommentar darin aber nur
 * beim ersten Mal ganz; in den anderen steht bloß sein Ende. LibreOffice (24.2 geprüft) öffnet dann die ganze
 * Datei nicht (#476).
 */

const STYLES = "styles.xml";
/** Eine Seitenvorlage mit Inhalt; eine ohne (`<style:master-page …/>`) hat keine Kommentare. */
const PAGE_STYLE = /<style:master-page [^>]*[^/]>[\s\S]*?<\/style:master-page>/g;
const START = /<office:annotation [^>]*office:name="([^"]*)"/g;
const END = /<office:annotation-end [^>]*office:name="([^"]*)"[^>]*\/>/g;

const withoutLooseEnds = (pageStyle: string): string => {
  const started = new Set([...pageStyle.matchAll(START)].map(([, name]) => name));
  return pageStyle.replace(END, (end, name: string) => (started.has(name) ? end : ""));
};

/** Die .odt, in der jeder Kommentar in der Seitenvorlage endet, in der er anfängt; sonst dieselben Bytes. */
export const repairOdtComments = (odt: Uint8Array): Uint8Array => {
  try {
    const { [STYLES]: bytes } = unzipSync(odt, { filter: ({ name }) => name === STYLES });
    if (!bytes) return odt;
    const styles = strFromU8(bytes);
    const repaired = styles.replace(PAGE_STYLE, withoutLooseEnds);
    return repaired === styles ? odt : withParts(odt, { [STYLES]: repaired });
  } catch (error) {
    // Lieber so gespeichert als gar nicht.
    console.warn("Comments in the .odt could not be made readable for other programs.", error);
    return odt;
  }
};
