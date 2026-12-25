import {
  type Converter,
  type ConvertFormat,
  converterPath,
  createConverter,
  type WorkerLike,
} from "@schreibzeug/editor-core";
import { prepareComments, prepareOdtComments, repairComments, repairOdtComments } from "@schreibzeug/ooxml";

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

/** A converter (x2t in a worker) from the engine the app was built with. */
export const newConverter = (): Converter => {
  const converter = createConverter(() => new Worker(converterPath(ENGINE_PATH)) as unknown as WorkerLike);
  return {
    ...converter,
    convert: async (bytes, from, to, media, csvDelimiter) => {
      const converted = await converter.convert(
        PREPARATIONS[from]?.(bytes) ?? bytes,
        from,
        to,
        media,
        csvDelimiter,
      );
      return { ...converted, bytes: REPAIRS[to]?.(converted.bytes) ?? converted.bytes };
    },
  };
};
