import { hasPlaceholder, keepPictures, restorePictures } from "./kept-pictures";
import { keepSources, restoreSources, type Sources } from "./kept-sources";
import { type Draw, type Previews, previewPictures, withoutPreviewKeys } from "./picture-previews";

/**
 * Behält für ein offenes Dokument, was x2t verliert: Bilder (kept-pictures.ts, picture-previews.ts) und die Adressen
 * von Tabellen und Filmen (kept-sources.ts). `keep` macht die Datei vor dem Öffnen fertig, `restore` legt nach dem
 * Speichern alles zurück; nur, was `keep` in einer geöffneten Datei gesehen hat.
 */
export const newKeeper = (draw: Draw) => {
  const links = new Set<string>();
  const previews: Previews = new Map();
  const sources: Sources = new Map();
  /** Ob ein Bild ersetzt wurde; eins in einer eingebetteten Datei steht nicht unter den Bildern des Dokuments. */
  const seen = { pictures: false };
  return {
    keep: async (file: Uint8Array): Promise<Uint8Array> => {
      const kept = keepPictures(await previewPictures(file, draw, previews));
      for (const link of kept.links) links.add(link);
      seen.pictures ||= kept.file !== file;
      const marked = keepSources(kept.file);
      for (const [key, address] of marked.sources) sources.set(key, address);
      return marked.file;
    },
    /** Die Bilder für x2t: hinter Vorschauen aus einem anderen Dokument ohne Kennung. */
    pictures: (media: Record<string, Uint8Array>) => withoutPreviewKeys(media, previews),
    restore: (file: Uint8Array, media: Record<string, Uint8Array>): Uint8Array => {
      const pictures = seen.pictures || hasPlaceholder(media) ? restorePictures(file, links, previews) : file;
      return restoreSources(pictures, sources);
    },
  };
};
