/** Ein TIFF ohne Kompression in einer Farbe (TIFF 6.0, Abschnitt 6), hier gemacht, damit die Tests keine Bilddatei brauchen. */
export const solidTiff = (width: number, height: number, colour: [number, number, number]): Uint8Array => {
  const SHORT = 3;
  const LONG = 4;
  const count = width * height * 3;
  const fields: [tag: number, type: number, count: number, value: number][] = [
    [256, LONG, 1, width],
    [257, LONG, 1, height],
    [258, SHORT, 3, 8], // je Farbe 8 Bit; der Wert ist die Stelle, an der die drei stehen
    [259, SHORT, 1, 1],
    [262, SHORT, 1, 2],
    [273, LONG, 1, 14],
    [277, SHORT, 1, 3],
    [278, LONG, 1, height],
    [279, LONG, 1, count],
  ];
  const directory = 14 + count + (count % 2);
  const view = new DataView(new ArrayBuffer(directory + 2 + fields.length * 12 + 4));
  view.setUint16(0, 0x4949);
  view.setUint16(2, 42, true);
  view.setUint32(4, directory, true);
  for (const at of [8, 10, 12]) view.setUint16(at, 8, true);
  const bytes = new Uint8Array(view.buffer);
  for (let at = 0; at < count; at += 1) bytes[14 + at] = colour[at % 3] ?? 0;
  view.setUint16(directory, fields.length, true);
  for (const [index, [tag, type, length, value]] of fields.entries()) {
    const at = directory + 2 + index * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, length, true);
    if (type === SHORT && length === 1) view.setUint16(at + 8, value, true);
    else view.setUint32(at + 8, value, true);
  }
  return bytes;
};
