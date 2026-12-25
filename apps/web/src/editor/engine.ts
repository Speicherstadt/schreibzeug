import {
  type Converter,
  type ConvertFormat,
  converterPath,
  createConverter,
  type WorkerLike,
} from "@schreibzeug/editor-core";
import { repairComments, repairOdtComments } from "@schreibzeug/ooxml";
import { withStandIns } from "./stand-ins";

/**
 * Where the engine is served: a folder named after the prepared engine, which browsers keep for
 * good (engine-plugin.ts, apps/server/src/web.ts cacheControlOf).
 */
export const ENGINE_PATH = import.meta.env.ENGINE_PATH;

/** Womit eine Datei aus dem Konverter trotz ihrer Kommentare auch LibreOffice öffnet. */
const REPAIRS: Partial<Record<ConvertFormat, (bytes: Uint8Array) => Uint8Array>> = {
  docx: repairComments,
  odt: repairOdtComments,
};

/** Wohin x2t ein SVG so schreibt, dass sich das Original zurücklegen lässt (stand-ins.ts); nicht nach OpenDocument. */
const HOLDS_STAND_INS: readonly ConvertFormat[] = ["docx", "xlsx", "pptx"];

/** A converter (x2t in a worker) from the engine the app was built with. */
export const newConverter = (): Converter => {
  const converter = createConverter(() => new Worker(converterPath(ENGINE_PATH)) as unknown as WorkerLike);
  return {
    ...converter,
    convert: async (bytes, from, to, media, csvDelimiter) => {
      const standIns =
        from === "bin" && media && HOLDS_STAND_INS.includes(to) ? await withStandIns(media) : null;
      const converted = await converter.convert(bytes, from, to, standIns?.media ?? media, csvDelimiter);
      const restored = standIns?.restore(converted.bytes) ?? converted.bytes;
      return { ...converted, bytes: REPAIRS[to]?.(restored) ?? restored };
    },
  };
};
