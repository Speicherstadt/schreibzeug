import { hasPlaceholder, keepPictures, restorePictures } from "./kept-pictures";
import { type Draw, type Previews, previewPictures } from "./picture-previews";

/**
 * Behält für ein offenes Dokument die Bilder, die x2t verliert (kept-pictures.ts, picture-previews.ts). `keep` macht die
 * Datei vor dem Öffnen fertig, `restore` legt nach dem Speichern alles zurück; nur, was `keep` in einer geöffneten Datei
 * gesehen hat.
 */
export const newKeeper = (draw: Draw) => {
  const links = new Set<string>();
  const previews: Previews = new Map();
  /** Ob ein Bild ersetzt wurde; eins in einer eingebetteten Datei steht nicht unter den Bildern des Dokuments. */
  const seen = { pictures: false };
  return {
    keep: async (file: Uint8Array): Promise<Uint8Array> => {
      const kept = keepPictures(await previewPictures(file, draw, previews));
      for (const link of kept.links) links.add(link);
      seen.pictures ||= kept.file !== file;
      return kept.file;
    },
    restore: (file: Uint8Array, media: Record<string, Uint8Array>): Uint8Array =>
      seen.pictures || hasPlaceholder(media) ? restorePictures(file, links, previews) : file,
  };
};
