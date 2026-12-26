import { strFromU8 } from "fflate";
import { METAFILE_TYPES, metafileKind } from "./metafile";

/*
 * Welche Bilder x2t unverändert durchreicht und welche nicht. An einem Format, das es nicht kennt, bricht es ab, dann
 * öffnet das ganze Dokument nicht; andere wandelt es in JPEG oder PNG und verkleinert sie dabei, oder es lässt sie beim
 * Speichern weg (gemessen an v9.3.2+4, #552).
 */

/** Die Typen für [Content_Types].xml, nach der Endung. */
export const PICTURE_TYPES = {
  ...METAFILE_TYPES,
  avif: "image/avif",
  bmp: "image/bmp",
  heic: "image/heic",
  heif: "image/heif",
  ico: "image/x-icon",
  jp2: "image/jp2",
  jxr: "image/vnd.ms-photo",
  pcx: "image/x-pcx",
  pct: "image/pict",
  pict: "image/pict",
  psd: "image/vnd.adobe.photoshop",
  svm: "image/x-svm",
  tga: "image/x-tga",
  tiff: "image/tiff",
  wdp: "image/vnd.ms-photo",
  /** Was sich nicht benennen lässt; so nennt auch Office manche Bilder. */
  tmp: "image/unknown",
};
export type PictureKind = keyof typeof PICTURE_TYPES;

const startsWith = (bytes: Uint8Array, start: readonly number[], at = 0) =>
  start.every((byte, index) => bytes[at + index] === byte);
const latin = (text: string) => [...text].map((character) => character.charCodeAt(0));

/** Reicht x2t durch, und der Browser zeigt es: PNG, JPEG, GIF, WebP; ein SVG ist Text. */
const isCopied = (bytes: Uint8Array) =>
  startsWith(bytes, [0x89, ...latin("PNG")]) ||
  startsWith(bytes, [0xff, 0xd8, 0xff]) ||
  startsWith(bytes, latin("GIF8")) ||
  (startsWith(bytes, latin("RIFF")) && startsWith(bytes, latin("WEBP"), 8)) ||
  /^(?:\xef\xbb\xbf)?\s*</.test(strFromU8(bytes.subarray(0, 64), true));

export const isBitmap = (bytes: Uint8Array) => startsWith(bytes, latin("BM"));

/** Was x2t lesen und als kleineres JPEG oder PNG zeigen kann. */
const SHOWN: { kind: PictureKind; start: readonly number[] }[] = [
  { kind: "tiff", start: [...latin("II"), 42, 0] },
  { kind: "tiff", start: [...latin("MM"), 0, 42] },
  { kind: "jp2", start: [0, 0, 0, 12, ...latin("jP  ")] },
  { kind: "ico", start: [0, 0, 1, 0] },
  // Die Versionen des Formats, die es gibt.
  ...[0, 2, 3, 4, 5].map((version) => ({ kind: "pcx" as const, start: [10, version, 1] })),
];
export const shownKind = (bytes: Uint8Array): PictureKind | undefined =>
  SHOWN.find(({ start }) => startsWith(bytes, start))?.kind;

const isKind = (ending: string): ending is PictureKind => Object.hasOwn(PICTURE_TYPES, ending);

/**
 * Was für ein Bild das ist, wenn x2t es nicht durchreicht, sonst undefined. Ein BMP gehört dazu; in der Datei selbst
 * wandelt es aber der Browser in PNG (apps/web/src/editor/bitmaps.ts).
 */
export const rareKind = (name: string, bytes: Uint8Array): PictureKind | undefined => {
  if (isCopied(bytes)) return undefined;
  const kind = metafileKind(name, bytes) ?? shownKind(bytes) ?? (isBitmap(bytes) ? "bmp" : undefined);
  const ending = name.split(".").at(-1)?.toLowerCase() ?? "";
  return kind ?? (isKind(ending) ? ending : "tmp");
};
