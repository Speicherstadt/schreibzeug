import {
  type Converter,
  type ConvertFormat,
  converterPath,
  createConverter,
  type WorkerLike,
} from "@schreibzeug/editor-core";
import {
  isPictureLost,
  prepareComments,
  prepareOdtComments,
  repairComments,
  repairOdtComments,
  type SvgFallbacks,
  svgFallbacks,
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
  odt: prepareOdtComments,
};

/** Womit eine Datei aus dem Konverter trotz ihrer Kommentare auch LibreOffice öffnet. */
const REPAIRS: Partial<Record<ConvertFormat, (bytes: Uint8Array) => Uint8Array>> = {
  docx: repairComments,
  odt: repairOdtComments,
};

/** Die Formate, in denen ein PNG neben jedem SVG liegt (@schreibzeug/ooxml svg-pictures.ts); OpenDocument geht anders. */
const HOLDS_FALLBACKS: readonly ConvertFormat[] = ["docx", "xlsx", "pptx"];

/** `restore`; fehlt danach ein Bild, steht der Grund in der Sprache der Oberfläche da. */
const restored = (restore: (file: Uint8Array) => Uint8Array, bytes: Uint8Array): Uint8Array => {
  try {
    return restore(bytes);
  } catch (error) {
    throw isPictureLost(error) ? new Error(m.engine_picture_lost(), { cause: error }) : error;
  }
};

/** A converter (x2t in a worker) from the engine the app was built with, for one document. */
export const newConverter = (): Converter => {
  const converter = withoutBitmaps(
    createConverter(() => new Worker(converterPath(ENGINE_PATH)) as unknown as WorkerLike),
  );
  /** Aus der geöffneten Datei; x2t gibt sie nicht heraus, und beim Speichern werden sie gebraucht. */
  const fallbacks: SvgFallbacks = new Map();
  return {
    ...converter,
    convert: async (bytes, from, to, media, csvDelimiter) => {
      if (HOLDS_FALLBACKS.includes(from))
        for (const [svg, picture] of svgFallbacks(bytes)) fallbacks.set(svg, picture);
      const standIns = media && HOLDS_FALLBACKS.includes(to) ? withSvgStandIns(media, fallbacks) : null;
      const converted = await converter.convert(
        PREPARATIONS[from]?.(bytes) ?? bytes,
        from,
        to,
        standIns?.media ?? media,
        csvDelimiter,
      );
      const whole = standIns ? restored(standIns.restore, converted.bytes) : converted.bytes;
      return { ...converted, bytes: REPAIRS[to]?.(whole) ?? whole };
    },
  };
};
