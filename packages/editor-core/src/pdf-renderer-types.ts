import type { PdfAnnotationInfo } from "./pdf-note-types";
import type { FittingZoom, PlaceInPdf } from "./pdf-zoom";

/** pdf/src/viewer.js `CHtmlPage`: the renderer that holds the file. */
export interface PdfRenderer extends FittingZoom, PlaceInPdf {
  /** Legt den markierten Text der Seite in `Text` ab und gibt ihn als HTML zurück. */
  Copy(selected: { Text: string }): string;
  /** The changes since the file was opened, as x2t reads them ("%PDF" + changes), or null. */
  Save(): Uint8Array | null;
  /** Dasselbe für Seiten, die ein eigenes PDF werden (pdf/src/document.js GetPagesBinary). */
  SaveForSplit(): Uint8Array;
  /** `nativeFile` ist drawingfile.wasm; die Datei samt allem, was seit dem Öffnen angehängt wurde. */
  file: { nativeFile: { getAnnotationsInfo(): PdfAnnotationInfo[] } };
  /** What waits until the text of all pages is read (findText, unshowTextMessage); null when nothing does. */
  fullTextMessageCallback: (() => void) | null;
  /** The selected match, marked on its page (drawCurrentSearchHighlight). */
  CurrentSearchNavi: object | null;
}

/** pdf/src/viewer.js `CHtmlPage`: die Seiten und ihr Platz im Frame (pdf-note-page.ts). */
export interface PdfPages {
  /** Die Seiten der Reihe nach; ein Eintrag bleibt derselbe, wenn sich seine Stelle ändert. */
  pagesInfo: { pages: object[] };
  /** Die Seite an diesem Punkt des Frames, von 0 gezählt, und wo auf ihr er liegt. */
  getPageByCoords(x: number, y: number): { index: number; x: number; y: number } | null;
}
