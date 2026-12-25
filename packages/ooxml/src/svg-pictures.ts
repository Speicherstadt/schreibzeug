import { strFromU8, strToU8 } from "fflate";
import { repacked } from "./repack";

/*
 * x2t bricht beim Speichern an einem SVG ab: Es rechnet daraus selbst ein Ersatzbild für Programme ohne SVG (core
 * v9.3.2, OOXML/Binary/Presentation/BinaryFileReaderWriter.cpp, GenerateImageExec). Ob ein Bild ein SVG ist, entscheidet
 * es am Inhalt. Steht unter dem Namen ein PNG, kopiert es nur: als „image1.svg“ für das Ersatzbild und als „media1.svg“
 * für das SVG daneben (`svgBlip`). Danach kommt hier das Original an seinen Platz, und das Ersatzbild heißt, was es ist.
 */

/** Hängt hinter dem Ende des PNG, wo es kein Programm liest, und sagt, für welches Bild es steht. */
const MARK = "schreibzeug-ersatz:";

export type MediaFiles = Record<string, Uint8Array>;

const joined = (first: Uint8Array, second: Uint8Array): Uint8Array => {
  const all = new Uint8Array(first.length + second.length);
  all.set(first);
  all.set(second, first.length);
  return all;
};

/** Das Ersatz-PNG für das Bild `name`, wie x2t es bekommt. */
export const standInFor = (name: string, png: Uint8Array): Uint8Array =>
  joined(png, strToU8(`${MARK}${name}`));

/** Das Ende eines PNG: der leere Block IEND mit seiner Prüfsumme. */
const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
/** Länger ist kein Name, den x2t beim Öffnen vergibt („display2image1.svg“). */
const MAX_NAME = 200;

const readStandIn = (bytes: Uint8Array): { name: string; png: Uint8Array } | null => {
  const from = Math.max(0, bytes.length - MARK.length - MAX_NAME);
  const at = strFromU8(bytes.subarray(from), true).lastIndexOf(MARK);
  const end = from + at;
  if (at < 0 || !PNG_END.every((byte, index) => bytes[end - PNG_END.length + index] === byte)) return null;
  return { name: strFromU8(bytes.subarray(end + MARK.length)), png: bytes.slice(0, end) };
};

const CONTENT_TYPES = "[Content_Types].xml";

const withPngType = (xml: string): string =>
  /<Default\s[^>]*Extension="png"/i.test(xml)
    ? xml
    : xml.replace(/<Types[^>]*>/, '$&<Default Extension="png" ContentType="image/png"/>');

/** Die Datei aus x2t mit den Originalen aus `media` an der Stelle der Ersatz-PNG. */
export const withOriginalPictures = (file: Uint8Array, media: MediaFiles): Uint8Array =>
  repacked(file, (parts) => {
    const renamed = new Set<string>();
    for (const [path, bytes] of Object.entries(parts)) {
      const [, stem, kind] = /^(.*\/media\/(image|media)\d+)\.svg$/.exec(path) ?? [];
      const standIn = stem ? readStandIn(bytes) : null;
      const original = standIn && media[standIn.name];
      if (!standIn || !original) continue;
      if (kind === "media") parts[path] = new Uint8Array(original);
      else {
        delete parts[path];
        parts[`${stem}.png`] = new Uint8Array(standIn.png);
        renamed.add(path);
      }
    }
    if (renamed.size === 0) return;

    const edit = (path: string, change: (xml: string) => string) => {
      const part = parts[path];
      if (part) parts[path] = strToU8(change(strFromU8(part)));
    };
    edit(CONTENT_TYPES, withPngType);
    for (const relations of Object.keys(parts).filter((path) => path.endsWith(".rels"))) {
      const folder = relations.split("/")[0];
      edit(relations, (xml) =>
        xml.replace(/(\bTarget="[^"]*?)(media\/[^"/]+)\.svg"/g, (target, before, stem) =>
          renamed.has(`${folder}/${stem}.svg`) ? `${before}${stem}.png"` : target,
        ),
      );
    }
  });
