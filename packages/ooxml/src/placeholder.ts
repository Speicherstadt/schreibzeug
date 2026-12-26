import { gzipSync, strToU8, zlibSync } from "fflate";

/*
 * Ein Platzhalter steht im Editor für ein Bild, das x2t nicht lesen kann: ein graues Feld mit Kreuz, wie es auch ein
 * fehlendes Bild beim Einfügen zeigt (editor-core pasted-images.ts). Hinter dem Ende des PNG, wo es kein Programm
 * liest, steht das Original. So geht es mit, wohin das Bild auch kopiert wird, und niemand muss sich merken, wofür es
 * steht. x2t kopiert ein PNG unverändert (core v9.3.2, OOXML/Binary/Presentation/imagemanager.cpp SaveImage).
 */

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GREY = [0xf4, 0xf4, 0xf5];
const DARK = [0x71, 0x71, 0x7a];
/** Die längere Seite in Bildpunkten; das Dokument streckt das Bild auf seine Größe. */
const LONG_SIDE = 240;
const SHORT_SIDE = 16;
const LINE = 2;

/** Ganz am Ende: davor die Länge des Originals in vier Byte. */
const MARK = strToU8("schreibzeug-original");

const uint32 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
};

const concat = (...parts: ArrayLike<number>[]): Uint8Array => {
  const whole = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  parts.reduce((at, part) => {
    whole.set(part, at);
    return at + part.length;
  }, 0);
  return whole;
};

/** Die CRC-32 steht am Ende jeder gzip-Datei (RFC 1952, 2.3.1), dort mit dem kleinsten Byte zuerst. */
export const crc32 = (bytes: Uint8Array) => gzipSync(bytes, { level: 0 }).slice(-8, -4).reverse();

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const typed = concat(strToU8(type), data);
  return concat(uint32(data.length), typed, crc32(typed));
};

/** Ein Rahmen und seine Diagonalen, ein Bit je Bildpunkt. */
const crossed = (width: number, height: number): Uint8Array => {
  const isLine = (x: number, y: number) => {
    const atEdge = Math.min(x, y, width - 1 - x, height - 1 - y) < LINE;
    const diagonal = (x * height) / width;
    const reach = LINE * Math.max(1, height / width);
    return atEdge || Math.abs(diagonal - y) < reach || Math.abs(height - diagonal - y) < reach;
  };
  const row = Math.ceil(width / 8) + 1;
  const bits = new Uint8Array(row * height);
  for (const at of Array.from({ length: width * height }, (_, index) => index)) {
    const [x, y] = [at % width, Math.floor(at / width)];
    if (isLine(x, y)) bits[y * row + 1 + (x >> 3)] = (bits[y * row + 1 + (x >> 3)] ?? 0) | (0x80 >> (x & 7));
  }
  return bits;
};

/** Breite und Höhe eines Bilds in irgendeiner Einheit; es zählt nur das Verhältnis. */
export type Size = { width: number; height: number };
const USUAL: Size = { width: 4, height: 3 };

const pixelsOf = ({ width, height }: Size): Size => {
  if (!(width > 0 && height > 0)) return pixelsOf(USUAL);
  const scale = LONG_SIDE / Math.max(width, height);
  const side = (length: number) => Math.max(SHORT_SIDE, Math.round(length * scale));
  return { width: side(width), height: side(height) };
};

/** Je Größe das fertige Feld; eine präparierte Datei von 80 KB nennt mehr als zehntausend Bilder und hielte sonst den Tab an. */
const boxes = new Map<string, Uint8Array>();

/** Das Feld mit Kreuz (PNG, 3. Ausgabe: 1 Bit mit Farbtabelle). */
const boxOf = (size: Size): Uint8Array => {
  const { width, height } = pixelsOf(size);
  const key = `${width}x${height}`;
  const box =
    boxes.get(key) ??
    concat(
      PNG_START,
      chunk("IHDR", concat(uint32(width), uint32(height), [1, 3, 0, 0, 0])),
      chunk("PLTE", concat(GREY, DARK)),
      chunk("IDAT", zlibSync(crossed(width, height))),
      chunk("IEND", new Uint8Array()),
    );
  boxes.set(key, box);
  return box;
};

/** Ein PNG oder JPEG und dahinter, wofür es steht; x2t kopiert beides unverändert. */
export const standingFor = (picture: Uint8Array, original: Uint8Array): Uint8Array =>
  concat(picture, original, uint32(original.length), MARK);

/** Das Feld mit Kreuz und dahinter das Original. */
export const placeholderFor = (original: Uint8Array, size: Size = USUAL): Uint8Array =>
  standingFor(boxOf(size), original);

export const isSame = (one: Uint8Array, other: Uint8Array) =>
  one.length === other.length && one.every((byte, index) => other[index] === byte);

/** Ob ein Bild, das so beginnt, ein Platzhalter sein kann: ein PNG mit einem Bit je Bildpunkt und Farbtabelle. */
export const mayBePlaceholder = (beginning: Uint8Array): boolean =>
  isSame(beginning.subarray(0, PNG_START.length), Uint8Array.from(PNG_START)) &&
  beginning[24] === 1 &&
  beginning[25] === 3;

/** Das Original hinter einem Platzhalter, sonst undefined. Schnell bei jedem anderen Bild. */
export const originalBehind = (picture: Uint8Array): Uint8Array | undefined => {
  const end = picture.length - MARK.length;
  if (end < 4 || !isSame(picture.subarray(end), MARK)) return undefined;
  const length = new DataView(picture.buffer, picture.byteOffset + end - 4).getUint32(0);
  return length <= end - 4 ? picture.subarray(end - 4 - length, end - 4) : undefined;
};

/**
 * Ob das Bild genau so aussieht, wie der Platzhalter für dieses Original. Ein präpariertes PNG könnte sonst im Editor
 * etwas zeigen und nach dem Speichern etwas anderes.
 */
export const isPlaceholderFor = (picture: Uint8Array, original: Uint8Array, size?: Size): boolean =>
  isSame(picture, placeholderFor(original, size));
