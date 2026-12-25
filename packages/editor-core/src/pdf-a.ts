import type { FontFile, MediaFiles } from "./converter";
import type { OpenOptions } from "./document";
import type { PdfEngineApi } from "./pdf-types";

/** The PDF with the changes made, drawn anew by x2t as PDF/A with the fonts the engine drew it with. */
export const savePdfA = async (
  api: PdfEngineApi,
  options: OpenOptions,
  fonts: FontFile[],
  media: MediaFiles,
): Promise<Uint8Array> => {
  if (!options.writePdfA) throw new Error("A PDF/A needs writePdfA.");
  return options.writePdfA(options.bytes, api.getDocumentRenderer().Save(), fonts, media);
};
