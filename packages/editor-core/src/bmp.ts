/** Die ersten Bytes eines BMP: „BM“ (BITMAPFILEHEADER). */
export const isBmp = ([first, second]: Uint8Array): boolean => first === 0x42 && second === 0x4d;

/**
 * Kompressionen, bei denen jede Zeile gleich lang ist: BI_RGB, BI_BITFIELDS (wingdi.h) und BI_ALPHABITFIELDS,
 * das es nur in Windows CE gab.
 */
const PLAIN = new Set([0, 3, 6]);
const RLE4 = 2;
/** BI_RLE8 und BI_RLE4. */
const RUN_LENGTH = new Set([1, RLE4]);

type Header = {
  start: number;
  width: number;
  height: number;
  bits: number;
  compression: number;
  /** Ob der Kopf eine Maske für Alpha nennt; nur dann darf ein BMP durchsichtig sein. */
  alpha: boolean;
};

/** Wo die RLE-Daten stehen und bis zu welchem Bildpunkt sie bis dahin reichen. */
type Reach = { at: number; row: number; column: number };

/**
 * Nach dem nächsten Paar aus Anzahl und Farbe; nach einer Null 0 = Zeilenende, 2 = Sprung, sonst so viele
 * einzelne Farben, auf gerade Länge aufgefüllt (Windows GDI, „Bitmap Compression“).
 */
const afterRun = (bytes: Uint8Array, { at, row, column }: Reach, compression: number): Reach => {
  const [count, value] = [bytes[at] ?? 0, bytes[at + 1] ?? 0];
  if (count > 0) return { at: at + 2, row, column: column + count };
  if (value === 0) return { at: at + 2, row: row + 1, column: 0 };
  if (value === 2)
    return { at: at + 4, row: row + (bytes[at + 3] ?? 0), column: column + (bytes[at + 2] ?? 0) };
  const length = compression === RLE4 ? Math.ceil(value / 2) : value;
  return { at: at + 2 + Math.ceil(length / 2) * 2, row, column: column + value };
};

/** Ob RLE-Daten bis zur Endmarke (0, 1) oder zum letzten Bildpunkt reichen. */
const reachesEnd = (bytes: Uint8Array, { start, width, height, compression }: Header): boolean => {
  const first: Reach = { at: start, row: 0, column: 0 };
  // let: Zeiger durch die Daten; jedes Paar sagt erst, wo das nächste beginnt.
  for (let reach = first; reach.at <= bytes.length; reach = afterRun(bytes, reach, compression)) {
    const { at, row, column } = reach;
    if (row >= height || (row === height - 1 && column >= width)) return true;
    if (at + 1 >= bytes.length) return false;
    if (bytes[at] === 0 && bytes[at + 1] === 1) return true;
  }
  return false;
};

/** Was der Kopf sagt (BITMAPCOREHEADER mit 12 Byte, sonst BITMAPINFOHEADER und seine Nachfolger). */
const headerOf = (bytes: Uint8Array): Header => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [start, size] = [view.getUint32(10, true), view.getUint32(14, true)];
  if (size === 12) {
    const [width, height] = [view.getUint16(18, true), view.getUint16(20, true)];
    return { start, width, height, bits: view.getUint16(24, true), compression: 0, alpha: false };
  }
  const [width, height] = [view.getInt32(18, true), Math.abs(view.getInt32(22, true))];
  const compression = view.getUint32(30, true);
  // Mit BI_BITFIELDS gibt es sie erst ab 56 Byte Kopf, mit BI_ALPHABITFIELDS immer; sie steht an derselben Stelle.
  const hasMask = compression === 6 || (compression === 3 && size >= 56);
  const alpha = hasMask && bytes.length >= 70 && view.getUint32(66, true) !== 0;
  return { start, width, height, bits: view.getUint16(28, true), compression, alpha };
};

/**
 * Ob alle Bildpunkte da sind. Chromium lehnt ein BMP ohne sie selbst ab; WebKitGTK macht daraus ein leeres
 * Bild und Firefox bei RLE ein teils schwarzes, und das stünde dann in der gespeicherten Datei.
 */
const isComplete = (bytes: Uint8Array): boolean => {
  if (bytes.length < 26) return false;
  const header = headerOf(bytes);
  const { start, width, height, bits, compression } = header;
  if (RUN_LENGTH.has(compression)) return reachesEnd(bytes, header);
  const row = Math.ceil((width * bits) / 32) * 4;
  return !PLAIN.has(compression) || start + row * height <= bytes.length;
};

type BrowserImages = Pick<typeof globalThis, "Blob" | "createImageBitmap" | "document">;

/**
 * Ob die Fläche so groß sein darf. Ist sie es nicht, bleibt sie in manchen Browsern leer, ohne einen Fehler
 * zu melden; dann ließe sich auch die letzte Ecke nicht färben.
 */
const isUsable = (context: CanvasRenderingContext2D, width: number, height: number): boolean => {
  const corner = [width - 1, height - 1, 1, 1] as const;
  context.fillRect(...corner);
  const isDrawn = context.getImageData(...corner).data[3] === 255;
  context.clearRect(...corner);
  return isDrawn;
};

/** Ob auf der Fläche nichts zu sehen ist; streifenweise, denn meist steht im ersten schon etwas. */
const isEmpty = (context: CanvasRenderingContext2D, width: number, height: number): boolean => {
  const rows = 64;
  return Array.from({ length: Math.ceil(height / rows) }, (_, strip) => strip * rows).every((top) =>
    context
      .getImageData(0, top, width, Math.min(rows, height - top))
      .data.every((value, index) => index % 4 !== 3 || value === 0),
  );
};

/**
 * Ein BMP als PNG, vom Browser gewandelt. x2t kann im WebAssembly-Build mit keinem BMP umgehen (#486).
 * Wirft, wenn es unvollständig ist, der Browser es nicht lesen kann oder es ihm zu groß ist.
 */
export const bmpToPng = async (bytes: Uint8Array, win: BrowserImages = globalThis): Promise<Uint8Array> => {
  if (!isComplete(bytes)) throw new Error("The BMP is shorter than its header says.");
  const bitmap = await win.createImageBitmap(new win.Blob([bytes as BlobPart]));
  const { width, height } = bitmap;
  const canvas = Object.assign(win.document.createElement("canvas"), { width, height });
  try {
    const context = canvas.getContext("2d");
    if (!context || !isUsable(context, width, height)) throw new Error(`No canvas for ${width} × ${height}.`);
    context.drawImage(bitmap, 0, 0);
    // WebKitGTK liefert manchmal ein leeres Bild statt eines Fehlers, etwa wenn einem RLE nur die Endmarke fehlt.
    if (!headerOf(bytes).alpha && isEmpty(context, width, height))
      throw new Error("The browser drew nothing.");
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error(`No PNG for ${width} × ${height}.`);
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    bitmap.close();
    // Gibt die Bildpunkte gleich frei; Safari behielte sie sonst, bis der Speicher aufgeräumt wird.
    canvas.width = 0;
    canvas.height = 0;
  }
};
