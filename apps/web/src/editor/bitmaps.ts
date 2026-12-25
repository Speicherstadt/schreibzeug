import { bmpToPng, type Converter, isBmp, type MediaFiles } from "@schreibzeug/editor-core";
import { replaceStartingWith } from "@schreibzeug/ooxml";
import { ownFailure } from "../api/client";
import { m } from "../paraglide/messages";

/*
 * x2t kann mit keinem BMP umgehen: Sein WebAssembly-Build bricht daran ab (#486), und läse er es, verkleinerte
 * er es beim Öffnen auf 1200 Bildpunkte im Textdokument und 2000 in Tabelle und Präsentation (core
 * OOXML/Binary/Presentation/imagemanager.h Clear, imagemanager.cpp c_nMaxImageSize). Ein PNG übernimmt er
 * unverändert, auch unter dem alten Namen, denn er erkennt Bilder am Inhalt. Deshalb wandelt der Browser jedes
 * BMP, bevor x2t es sieht. Die Datei auf dem Server ändert sich dadurch erst beim Speichern.
 */

const BMP_START = new Uint8Array([0x42, 0x4d]);
const ZIP_START = [0x50, 0x4b, 0x03, 0x04];

const isZip = (bytes: Uint8Array): boolean => ZIP_START.every((byte, index) => bytes[index] === byte);

/** Ein Bild zum Einfügen: ein BMP als PNG, alles andere, wie es ist. */
export const insertable = async (bytes: Uint8Array): Promise<Uint8Array> => {
  if (!isBmp(bytes)) return bytes;
  return bmpToPng(bytes).catch(() => {
    throw ownFailure(m.bitmaps_unreadable());
  });
};

/** Lässt den Browser zeichnen und auf Klicks antworten, bevor es weitergeht. */
const letPageAnswer = () => new Promise<void>((resolve) => setTimeout(resolve));

type Convert<T> = (bytes: Uint8Array, media: MediaFiles) => Promise<T>;

/** Gibt x2t das Dokument und seine Bilder ohne BMP, wenn der Konverter dann noch gebraucht wird. */
const convertWithPng = async <T>(
  bytes: Uint8Array,
  media: MediaFiles,
  closed: AbortSignal,
  convert: Convert<T>,
): Promise<T> => {
  const unreadable: unknown[] = [];
  // Was der Browser nicht lesen kann (null), bekommt x2t, wie es ist: Nur x2t weiß, ob es ein Bild des Dokuments
  // ist (editor-core media.ts withMediaOf). Ist es eines, bricht x2t ab, und dann ist das hier der Grund.
  const toPng = async (bmp: () => Uint8Array): Promise<Uint8Array | null> => {
    if (closed.aborted) return null;
    try {
      return await bmpToPng(bmp());
    } catch (error) {
      unreadable.push(error);
      return null;
    } finally {
      // Auspacken und Prüfen laufen am Stück, je Bild bis zu einigen Sekunden.
      await letPageAnswer();
    }
  };
  const pictures: MediaFiles = {};
  for (const [name, picture] of Object.entries(media))
    pictures[name] = (isBmp(picture) && (await toPng(() => picture))) || picture;
  // Ein beschädigtes Archiv meldet x2t selbst.
  const source = isZip(bytes) ? await replaceStartingWith(bytes, BMP_START, toPng).catch(() => bytes) : bytes;
  // Sonst startete ein geschlossener Konverter noch einmal, und niemand beendete ihn mehr.
  closed.throwIfAborted();
  try {
    return await convert(source, pictures);
  } catch (error) {
    throw unreadable.length > 0 ? ownFailure(m.bitmaps_unreadable(), error) : error;
  }
};

/** Derselbe Konverter, dem der Browser jedes BMP als PNG gibt. */
export const withoutBitmaps = (converter: Converter): Converter => {
  const life = new AbortController();
  const run = async <T>(source: Uint8Array, media: MediaFiles, convert: Convert<T>) =>
    convertWithPng(source, media, life.signal, convert);
  return {
    convert: (source, from, to, media = {}, csvDelimiter) =>
      run(source, media, (bytes, pictures) => converter.convert(bytes, from, to, pictures, csvDelimiter)),
    renderPdf: (source, commands, fonts, media = {}, pdfa) =>
      run(source, media, (bytes, pictures) => converter.renderPdf(bytes, commands, fonts, pictures, pdfa)),
    writePdfA: (source, changes, fonts, media = {}) =>
      run(source, media, (bytes, pictures) => converter.writePdfA(bytes, changes, fonts, pictures)),
    applyPdfChanges: (source, changes, media = {}) =>
      run(source, media, (bytes, pictures) => converter.applyPdfChanges(bytes, changes, pictures)),
    terminate: () => {
      life.abort(new Error("The converter was closed."));
      converter.terminate();
    },
  };
};
