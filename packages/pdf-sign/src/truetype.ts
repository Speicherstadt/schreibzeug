/**
 * Liest eine TrueType-Schrift, so weit der Prüfbericht sie braucht (report.ts), und schreibt sie mit nur
 * den benutzten Glyphen neu. Quelle: Apple TrueType Reference Manual und OpenType 1.9 (cmap, glyf,
 * loca, hmtx, head, hhea, maxp, OS/2). Nur für die eine Schrift, die mitkommt, nicht für fremde Dateien.
 */

/** Was ein PDF von der Schrift braucht; alle Maße in Tausendstel der Schriftgröße (ISO 32000-1 9.2.4). */
export type TrueType = {
  /** Die Glyphe zu einem Zeichen; 0 (.notdef), wenn die Schrift keine hat. */
  glyphOf: (codePoint: number) => number;
  advance: (glyph: number) => number;
  box: [number, number, number, number];
  ascent: number;
  descent: number;
  capHeight: number;
  /** Die Schrift nur mit diesen Glyphen; ihre Nummern bleiben. */
  subset: (glyphs: ReadonlySet<number>) => Uint8Array;
};

type Tables = Map<string, DataView>;

const tablesOf = (font: Uint8Array): Tables => {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  return new Map(
    Array.from({ length: view.getUint16(4) }, (_, index) => {
      const at = 12 + 16 * index;
      const tag = String.fromCharCode(...font.subarray(at, at + 4));
      return [
        tag,
        new DataView(font.buffer, font.byteOffset + view.getUint32(at + 8), view.getUint32(at + 12)),
      ];
    }),
  );
};

const tableOf = (tables: Tables, tag: string): DataView => {
  const table = tables.get(tag);
  if (!table) throw new Error(`Der Schrift fehlt die Tabelle ${tag}.`);
  return table;
};

/** cmap, Format 4 für Windows und Unicode (3, 1): Abschnitte aus Anfang, Ende, Versatz und Zeiger. */
const readCmap = (cmap: DataView): Map<number, number> => {
  const record = Array.from({ length: cmap.getUint16(2) }, (_, index) => 4 + 8 * index).find(
    (at) => cmap.getUint16(at) === 3 && cmap.getUint16(at + 2) === 1,
  );
  const start = record === undefined ? 0 : cmap.getUint32(record + 4);
  if (record === undefined || cmap.getUint16(start) !== 4) throw new Error("Der Schrift fehlt cmap (3, 1).");
  const count = cmap.getUint16(start + 6) / 2;
  const segments = Array.from({ length: count }, (_, segment) => {
    const at = (column: number) => start + 14 + 2 * column * count + (column > 0 ? 2 : 0) + 2 * segment;
    const [end, first, delta] = [0, 1, 2].map((column) => cmap.getUint16(at(column))) as [
      number,
      number,
      number,
    ];
    const range = cmap.getUint16(at(3));
    const glyphAt = (code: number): number => {
      if (range === 0) return (code + delta) & 0xffff;
      const glyph = cmap.getUint16(at(3) + range + 2 * (code - first));
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    };
    return Array.from({ length: end - first + 1 }, (_, offset): [number, number] => [
      first + offset,
      glyphAt(first + offset),
    ]);
  });
  return new Map(segments.flat().filter(([code, glyph]) => code !== 0xffff && glyph !== 0));
};

/** Merker einer zusammengesetzten Glyphe (glyf, „Composite Glyph Description“). */
const WORDS = 0x0001;
const SCALE = 0x0008;
const MORE = 0x0020;
const TWO_SCALES = 0x0040;
const TWO_BY_TWO = 0x0080;

/** Aus welchen Glyphen eine zusammengesetzte besteht („ü“ aus „u“ und Trema); eine einfache aus keinen. */
const partsOf = (glyph: DataView): number[] => {
  if (glyph.byteLength === 0 || glyph.getInt16(0) >= 0) return [];
  const parts: number[] = [];
  const read = (at: number): void => {
    const flags = glyph.getUint16(at);
    parts.push(glyph.getUint16(at + 2));
    const scale = flags & SCALE ? 2 : flags & TWO_SCALES ? 4 : flags & TWO_BY_TWO ? 8 : 0;
    if (flags & MORE) read(at + 4 + (flags & WORDS ? 4 : 2) + scale);
  };
  read(10);
  return parts;
};

/** Mit allen Teilen der zusammengesetzten Glyphen; .notdef gehört immer dazu. */
const withParts = (glyphs: ReadonlySet<number>, outline: (glyph: number) => DataView): Set<number> => {
  const all = new Set<number>();
  const add = (glyph: number): void => {
    if (all.has(glyph)) return;
    all.add(glyph);
    partsOf(outline(glyph)).forEach(add);
  };
  [0, ...glyphs].forEach(add);
  return all;
};

const bytesOf = (view: DataView) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
const padded = (length: number) => (length + 3) & ~3;

/** Die Summe der Tabelle als 32-Bit-Zahlen, mit Nullen aufgefüllt („Calculating Checksums“). */
const checksum = (bytes: Uint8Array): number => {
  const whole = new Uint8Array(padded(bytes.length));
  whole.set(bytes);
  const view = new DataView(whole.buffer);
  return Array.from({ length: whole.length / 4 }, (_, at) => view.getUint32(4 * at)).reduce(
    (sum, value) => (sum + value) >>> 0,
    0,
  );
};

/** Setzt die Tabellen zu einer Schrift zusammen, samt den Summen im Verzeichnis und in head. */
const assemble = (tables: [string, Uint8Array][]): Uint8Array => {
  const sorted = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const count = sorted.length;
  const power = 2 ** Math.floor(Math.log2(count));
  const directory = 12 + 16 * count;
  const offsets = sorted.map(
    (_, index) =>
      directory + sorted.slice(0, index).reduce((sum, [, bytes]) => sum + padded(bytes.length), 0),
  );
  const last = sorted.at(-1)?.[1].length ?? 0;
  const font = new Uint8Array((offsets.at(-1) ?? directory) + padded(last));
  const view = new DataView(font.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, count);
  view.setUint16(6, 16 * power);
  view.setUint16(8, Math.log2(power));
  view.setUint16(10, 16 * (count - power));
  sorted.forEach(([tag, bytes], index) => {
    const at = 12 + 16 * index;
    const offset = offsets[index] ?? 0;
    font.set(new TextEncoder().encode(tag), at);
    view.setUint32(at + 4, checksum(bytes));
    view.setUint32(at + 8, offset);
    view.setUint32(at + 12, bytes.length);
    font.set(bytes, offset);
  });
  // head.checkSumAdjustment, vorher 0: 0xB1B0AFBA minus die Summe der ganzen Schrift.
  const head = offsets[sorted.findIndex(([tag]) => tag === "head")] ?? 0;
  view.setUint32(head + 8, (0xb1b0afba - checksum(font)) >>> 0);
  return font;
};

export const readTrueType = (font: Uint8Array): TrueType => {
  const tables = tablesOf(font);
  const [head, hhea, hmtx, loca, glyf] = ["head", "hhea", "hmtx", "loca", "glyf"].map((tag) =>
    tableOf(tables, tag),
  ) as [DataView, DataView, DataView, DataView, DataView];
  if (head.getInt16(50) !== 1) throw new Error("Die Schrift hat kein loca mit 32 Bit.");
  const perThousand = (value: number) => (value * 1000) / head.getUint16(18);
  const glyphs = readCmap(tableOf(tables, "cmap"));
  const metrics = hhea.getUint16(34);
  const outline = (glyph: number) => {
    const from = loca.getUint32(4 * glyph);
    return new DataView(glyf.buffer, glyf.byteOffset + from, loca.getUint32(4 * glyph + 4) - from);
  };

  const subset = (used: ReadonlySet<number>): Uint8Array => {
    const kept = withParts(used, outline);
    const count = loca.byteLength / 4 - 1;
    const newLoca = new DataView(new ArrayBuffer(loca.byteLength));
    const outlines: Uint8Array[] = [];
    Array.from({ length: count }, (_, glyph) => glyph).reduce((offset, glyph) => {
      const bytes = kept.has(glyph) ? bytesOf(outline(glyph)) : new Uint8Array();
      const whole = new Uint8Array(padded(bytes.length));
      whole.set(bytes);
      outlines.push(whole);
      newLoca.setUint32(4 * glyph + 4, offset + whole.length);
      return offset + whole.length;
    }, 0);
    const newGlyf = new Uint8Array(outlines.reduce((sum, bytes) => sum + bytes.length, 0));
    outlines.reduce((offset, bytes) => {
      newGlyf.set(bytes, offset);
      return offset + bytes.length;
    }, 0);
    const newHead = bytesOf(head).slice();
    new DataView(newHead.buffer).setUint32(8, 0);
    // Was ein PDF von einer CIDFontType2-Schrift verlangt (ISO 32000-1 9.9, Tabelle 126).
    const unchanged = ["cvt ", "fpgm", "prep", "hhea", "hmtx", "maxp"].map((tag): [string, Uint8Array] => [
      tag,
      bytesOf(tableOf(tables, tag)),
    ]);
    return assemble([...unchanged, ["head", newHead], ["loca", bytesOf(newLoca)], ["glyf", newGlyf]]);
  };

  return {
    glyphOf: (codePoint) => glyphs.get(codePoint) ?? 0,
    // Die letzten Glyphen teilen sich die letzte Breite (hmtx).
    advance: (glyph) => perThousand(hmtx.getUint16(4 * Math.min(glyph, metrics - 1))),
    box: [36, 38, 40, 42].map((at) => Math.round(perThousand(head.getInt16(at)))) as TrueType["box"],
    ascent: Math.round(perThousand(hhea.getInt16(4))),
    descent: Math.round(perThousand(hhea.getInt16(6))),
    capHeight: Math.round(perThousand(tableOf(tables, "OS/2").getInt16(88))),
    subset,
  };
};
