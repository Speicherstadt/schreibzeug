import {
  type Convert,
  type Converter,
  type ConvertFormat,
  converterPath,
  createConverter,
  type WorkerLike,
} from "@schreibzeug/editor-core";
import {
  hasPlaceholder,
  isPictureLost,
  keepPictures,
  prepareComments,
  prepareOdp,
  prepareOds,
  prepareOdt,
  repairComments,
  repairOdpComments,
  repairOdtComments,
  restorePictures,
  type SvgFallbacks,
  svgFallbacks,
  withoutEmptyFirstPages,
  withSectionHeaders,
  withSvgStandIns,
} from "@schreibzeug/ooxml";
import { m } from "../paraglide/messages";
import { withoutBitmaps } from "./bitmaps";

/**
 * Where the engine is served: a folder named after the prepared engine, which browsers keep for
 * good (engine-plugin.ts, apps/server/src/web.ts cacheControlOf).
 */
export const ENGINE_PATH = import.meta.env.ENGINE_PATH;

/** Womit eine Datei vor dem Konverter mit allem im Editor ankommt. */
const PREPARATIONS: Partial<Record<ConvertFormat, (bytes: Uint8Array) => Uint8Array>> = {
  docx: prepareComments,
  odp: prepareOdp,
  ods: prepareOds,
  odt: prepareOdt,
};

/** Womit eine Datei aus dem Konverter samt ihren Kommentaren auch in LibreOffice stimmt. */
const REPAIRS: Partial<Record<ConvertFormat, (bytes: Uint8Array) => Uint8Array>> = {
  docx: repairComments,
  odp: repairOdpComments,
  odt: repairOdtComments,
};

/**
 * Die Formate, in denen ein PNG neben jedem SVG liegt (@schreibzeug/ooxml svg-pictures.ts) und Platzhalter für Bilder
 * stehen, die x2t nicht lesen kann (kept-pictures.ts); OpenDocument geht anders.
 */
const OFFICE_FORMATS: readonly ConvertFormat[] = ["docx", "xlsx", "pptx"];

/** `restore`; fehlt danach ein Bild, steht der Grund in der Sprache der Oberfläche da. */
const restored = (restore: (file: Uint8Array) => Uint8Array, bytes: Uint8Array): Uint8Array => {
  try {
    return restore(bytes);
  } catch (error) {
    throw isPictureLost(error) ? new Error(m.engine_picture_lost(), { cause: error }) : error;
  }
};

/**
 * Ein Dokument als .odt mit den Kopf- und Fußzeilen jedes Abschnitts: x2t geht dafür selbst über .docx, hier in zwei
 * Schritten, weil dazwischen etwas zu ergänzen ist (#571).
 */
const convertToOdt =
  (convert: Convert): Convert =>
  async (bytes, from, to, media) => {
    const { docx, firstPages, withoutRoom } = withSectionHeaders(
      (await convert(bytes, from, "docx", media)).bytes,
    );
    const converted = await convert(docx, "docx", to);
    return { ...converted, bytes: withoutEmptyFirstPages(converted.bytes, firstPages, withoutRoom) };
  };

/** A converter (x2t in a worker) from the engine the app was built with, for one document. */
export const newConverter = (): Converter => {
  const converter = withoutBitmaps(
    createConverter(() => new Worker(converterPath(ENGINE_PATH)) as unknown as WorkerLike),
  );
  /** Aus der geöffneten Datei; x2t gibt sie nicht heraus, und beim Speichern werden sie gebraucht. */
  const fallbacks: SvgFallbacks = new Map();
  /** Die Adressen verknüpfter Bilder aus der geöffneten Datei; nur sie kommen beim Speichern zurück. */
  const links = new Set<string>();
  const closed = new AbortController();
  const convertAny: Convert = async (bytes, from, to, media, csvDelimiter) => {
    const direct = () => converter.convert(bytes, from, to, media, csvDelimiter);
    if (from !== "bin" || to !== "odt") return direct();
    try {
      return await convertToOdt(converter.convert)(bytes, from, to, media);
    } catch (error) {
      // Ein neuer Versuch startete einen Worker, den niemand mehr beendet.
      if (closed.signal.aborted) throw error;
      // Lieber ohne die Kopfzeilen einzelner Abschnitte gespeichert als gar nicht.
      console.warn("The .odt could not keep the headers of every section.", error);
      return direct();
    }
  };
  return {
    ...converter,
    terminate: () => {
      closed.abort();
      converter.terminate();
    },
    convert: async (bytes, from, to, media, csvDelimiter) => {
      const kept = OFFICE_FORMATS.includes(from) ? keepPictures(bytes) : { file: bytes, links: [] };
      for (const link of kept.links) links.add(link);
      if (OFFICE_FORMATS.includes(from))
        for (const [svg, picture] of svgFallbacks(bytes)) fallbacks.set(svg, picture);
      const standIns = media && OFFICE_FORMATS.includes(to) ? withSvgStandIns(media, fallbacks) : null;
      const converted = await convertAny(
        PREPARATIONS[from]?.(kept.file) ?? kept.file,
        from,
        to,
        standIns?.media ?? media,
        csvDelimiter,
      );
      const withSvgs = standIns ? restored(standIns.restore, converted.bytes) : converted.bytes;
      const holdsPlaceholder = kept.file !== bytes || (media !== undefined && hasPlaceholder(media));
      const whole =
        holdsPlaceholder && OFFICE_FORMATS.includes(to) ? restorePictures(withSvgs, links) : withSvgs;
      return { ...converted, bytes: REPAIRS[to]?.(whole) ?? whole };
    },
  };
};
