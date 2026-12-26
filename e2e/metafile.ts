/* Ein blaues Rechteck als EMF und als WMF, hier gemacht, damit die Tests keine Bilddatei brauchen. */

const bytesOf = (...words: [value: number, size: 2 | 4][]): Uint8Array => {
  const view = new DataView(new ArrayBuffer(words.reduce((sum, [, size]) => sum + size, 0)));
  words.reduce((at, [value, size]) => {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    return at + size;
  }, 0);
  return new Uint8Array(view.buffer);
};
const long = (...values: number[]) => values.map((value): [number, 4] => [value, 4]);
const short = (...values: number[]) => values.map((value): [number, 2] => [value, 2]);

const BLUE = 0xc80000;

/** 60 × 40 mm (MS-EMF 2.3.4.2 EMR_HEADER, 2.3.7.1, 2.3.8.1, 2.3.5.34 EMR_RECTANGLE, 2.3.4.1 EMR_EOF). */
export const emf = bytesOf(
  ...long(1, 88, 0, 0, 600, 400, 0, 0, 6000, 4000, 0x464d4520, 0x10000, 88 + 24 + 12 + 24 + 20, 5),
  ...short(2, 0),
  ...long(0, 0, 0, 1920, 1080, 320, 180),
  ...long(39, 24, 1, 0, BLUE, 0),
  ...long(37, 12, 1),
  ...long(43, 24, 10, 10, 590, 390),
  ...long(14, 20, 0, 16, 20),
);

/** Dasselbe mit dem Kopf von Aldus (MS-WMF 2.3.2.3, 2.3.2.2, 2.3.4.1, 2.3.4.10, 2.3.3.17, 2.3.2.1). */
export const wmf = ((): Uint8Array => {
  const placeable = [0xcdd7, 0x9ac6, 0, 0, 0, 600, 400, 254, 0, 0];
  const checksum = placeable.reduce((sum, word) => sum ^ word, 0);
  return bytesOf(
    ...short(...placeable, checksum),
    ...short(1, 9, 0x300, 9 + 5 + 5 + 7 + 4 + 7 + 3, 0, 1, 7, 0, 0),
    ...short(5, 0, 0x20b, 0, 0),
    ...short(5, 0, 0x20c, 400, 600),
    ...short(7, 0, 0x2fc, 0, BLUE & 0xffff, BLUE >>> 16, 0),
    ...short(4, 0, 0x12d, 0),
    ...short(7, 0, 0x41b, 390, 590, 10, 10),
    ...short(3, 0, 0),
  );
})();
