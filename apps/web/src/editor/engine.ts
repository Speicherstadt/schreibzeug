import { type Converter, converterPath, createConverter, type WorkerLike } from "@schreibzeug/editor-core";
import { repairComments } from "@schreibzeug/ooxml";
import { withoutBitmaps } from "./bitmaps";

/**
 * Where the engine is served: a folder named after the prepared engine, which browsers keep for
 * good (engine-plugin.ts, apps/server/src/web.ts cacheControlOf).
 */
export const ENGINE_PATH = import.meta.env.ENGINE_PATH;

/** A converter (x2t in a worker) from the engine the app was built with; its .docx open in LibreOffice too. */
export const newConverter = (): Converter => {
  const converter = withoutBitmaps(
    createConverter(() => new Worker(converterPath(ENGINE_PATH)) as unknown as WorkerLike),
  );
  return {
    ...converter,
    convert: async (bytes, from, to, media, csvDelimiter) => {
      const converted = await converter.convert(bytes, from, to, media, csvDelimiter);
      return to === "docx" ? { ...converted, bytes: repairComments(converted.bytes) } : converted;
    },
  };
};
