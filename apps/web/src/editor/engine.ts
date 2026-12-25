import {
  type Convert,
  type Converter,
  type ConvertFormat,
  converterPath,
  createConverter,
  type WorkerLike,
} from "@schreibzeug/editor-core";
import {
  prepareComments,
  repairComments,
  repairOdtComments,
  separateOdtSections,
  withoutEmptyFirstPages,
  withSectionHeaders,
} from "@schreibzeug/ooxml";

/**
 * Where the engine is served: a folder named after the prepared engine, which browsers keep for
 * good (engine-plugin.ts, apps/server/src/web.ts cacheControlOf).
 */
export const ENGINE_PATH = import.meta.env.ENGINE_PATH;

/** Womit eine Datei vor dem Konverter mit allem im Editor ankommt. */
const PREPARATIONS: Partial<Record<ConvertFormat, (bytes: Uint8Array) => Uint8Array>> = {
  docx: prepareComments,
  odt: separateOdtSections,
};

/** Womit eine Datei aus dem Konverter trotz ihrer Kommentare auch LibreOffice öffnet. */
const REPAIRS: Partial<Record<ConvertFormat, (bytes: Uint8Array) => Uint8Array>> = {
  docx: repairComments,
  odt: repairOdtComments,
};

/**
 * Ein Dokument als .odt mit den Kopf- und Fußzeilen jedes Abschnitts: x2t geht dafür selbst über .docx, hier in zwei
 * Schritten, weil dazwischen etwas zu ergänzen ist (#571).
 */
const convertToOdt =
  (convert: Convert): Convert =>
  async (bytes, from, to, media) => {
    const { docx, firstPages } = withSectionHeaders((await convert(bytes, from, "docx", media)).bytes);
    const converted = await convert(docx, "docx", to);
    return { ...converted, bytes: withoutEmptyFirstPages(converted.bytes, firstPages) };
  };

/** A converter (x2t in a worker) from the engine the app was built with. */
export const newConverter = (): Converter => {
  const converter = createConverter(() => new Worker(converterPath(ENGINE_PATH)) as unknown as WorkerLike);
  const closed = new AbortController();
  return {
    ...converter,
    terminate: () => {
      closed.abort();
      converter.terminate();
    },
    convert: async (bytes, from, to, media, csvDelimiter) => {
      const prepared = PREPARATIONS[from]?.(bytes) ?? bytes;
      const direct = () => converter.convert(prepared, from, to, media, csvDelimiter);
      const converted = await (from === "bin" && to === "odt"
        ? convertToOdt(converter.convert)(prepared, from, to, media).catch((error) => {
            // Ein neuer Versuch startete einen Worker, den niemand mehr beendet.
            if (closed.signal.aborted) throw error;
            // Lieber ohne die Kopfzeilen einzelner Abschnitte gespeichert als gar nicht.
            console.warn("The .odt could not keep the headers of every section.", error);
            return direct();
          })
        : direct());
      return { ...converted, bytes: REPAIRS[to]?.(converted.bytes) ?? converted.bytes };
    },
  };
};
