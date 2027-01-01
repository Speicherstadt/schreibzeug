import type { OpenOptions } from "./document";
import type { WithMedia } from "./media";
import type { PdfDocument, PdfEngineApi } from "./pdf-types";

/** Ob die Datei eine Signatur enthält (ISO 32000-1 12.8.1, `/ByteRange`); ein leeres Signaturfeld ist noch keine. */
const isSigned = (bytes: Uint8Array): boolean =>
  new TextDecoder("latin1").decode(bytes).includes("/ByteRange");

/**
 * Ob seit dem Öffnen jemand etwas geändert hat: Gesendetes von allen steht im gemeinsamen Verlauf
 * (common/collaborativeHistory.js), noch nicht Gesendetes im eigenen (word/Editor/History.js).
 */
const isChanged = ({ History, CollaborativeEditing }: PdfDocument): boolean =>
  CollaborativeEditing.CoHistory.Changes.length > 0 ||
  History.Points.slice(0, History.Index + 1).some(({ Items }) => Items.length > 0);

/**
 * Nimmt die Änderungen sofort auf; ins PDF schreibt sie erst der Aufruf des Ergebnisses. Ohne Änderung bleibt
 * ein signiertes PDF Byte für Byte, wie es ist: Die Engine schreibt auch dann etwas (pdf/src/viewer.js Save,
 * `checkMemory`), und eine Signatur deckte die Datei nicht mehr ganz ab (#726).
 */
export const copyPdf = (
  api: PdfEngineApi,
  options: OpenOptions,
  withMedia: WithMedia,
): (() => Promise<Uint8Array>) => {
  // Zuerst: `Save` übernimmt, was in einem offenen Feld steht, und erst dann steht es im Verlauf.
  const changes = api.getDocumentRenderer().Save();
  const isOriginal = !changes || (isSigned(options.bytes) && !isChanged(api.getPDFDoc()));
  return async () => {
    if (isOriginal) return options.bytes;
    const { applyPdfChanges } = options;
    if (!applyPdfChanges) throw new Error("Saving a PDF needs applyPdfChanges.");
    // The images the changes refer to go beside them into "media/", where x2t reads them.
    return withMedia((media) => applyPdfChanges(options.bytes, changes, media));
  };
};

/**
 * Saves the PDF: the editor's changes since it was opened (pdf/src/viewer.js Save, relative to the
 * file it opened), written by x2t into that same file.
 */
export const savePdf = async (
  api: PdfEngineApi,
  options: OpenOptions,
  withMedia: WithMedia,
): Promise<Uint8Array> => copyPdf(api, options, withMedia)();
