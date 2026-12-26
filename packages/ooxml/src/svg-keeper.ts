import { type SvgFallbacks, svgFallbacks, svgKey } from "./svg-fallbacks";
import { EMPTY_PNG, extensionOf, withSvgStandIns } from "./svg-pictures";
import { MAX_UNZIPPED_BYTES } from "./unzip";

type MediaFiles = Record<string, Uint8Array>;

const isSvgName = (name: string) => name.endsWith(".svg");

/**
 * Behält für ein offenes Dokument seine SVG und die Bilder daneben. Zu sehen ist das Bild daneben, im Editor und im
 * PDF, unter dem Namen des SVG, denn so nennt es das Dokument. Das SVG selbst bekommt der Browser nie: Es könnte Skripte
 * ausführen, fremde Adressen abrufen, und an einem präparierten zeichnet er beliebig lange. x2t stürzt daran ab.
 */
export const newSvgKeeper = () => {
  /** x2t gibt sie beim Öffnen nicht heraus, und beim Speichern werden sie gebraucht. */
  const fallbacks: SvgFallbacks = new Map();
  /** Die SVG, für die ein anderes Bild zu sehen ist, nach dem Namen, den x2t ihnen gab; der Server vergibt keine Namen auf .svg. */
  const hidden = new Map<string, Uint8Array>();
  const originals = (media: MediaFiles): MediaFiles =>
    Object.fromEntries(Object.entries(media).map(([name, bytes]) => [name, hidden.get(name) ?? bytes]));
  return {
    /** Die Bilder der geöffneten Datei `file`, wie der Editor sie zeigt. */
    shown: (file: Uint8Array, media: MediaFiles): MediaFiles => {
      for (const [svg, picture] of svgFallbacks(file)) fallbacks.set(svg, picture);
      /** Dasselbe Bild kann neben Tausenden SVG liegen, und der Browser hält es für jeden Namen einmal. */
      const room = { left: MAX_UNZIPPED_BYTES };
      return Object.fromEntries(
        Object.entries(media).map(([name, bytes]) => {
          const beside = isSvgName(name) ? fallbacks.get(svgKey(bytes)) : undefined;
          // Neben einem SVG kann in einer präparierten Datei alles liegen, auch noch ein SVG.
          if (!beside || !extensionOf(beside) || beside.length > room.left) return [name, bytes];
          room.left -= beside.length;
          hidden.set(name, bytes);
          return [name, beside];
        }),
      );
    },
    /** Die Bilder des Dokuments, wieder mit den SVG aus der geöffneten Datei. */
    originals,
    /** Was x2t zum Speichern statt der SVG aus `originals` bekommt (`withSvgStandIns`). */
    standIns: (media: MediaFiles) => withSvgStandIns(media, fallbacks),
    /** Die Bilder für ein PDF; ein SVG ohne Bild daneben fehlt darin, wie im Editor. */
    forPdf: (media: MediaFiles): MediaFiles =>
      Object.fromEntries(
        Object.entries(media).map(([name, bytes]) => [
          name,
          isSvgName(name) && !extensionOf(bytes) ? EMPTY_PNG : bytes,
        ]),
      ),
  };
};
