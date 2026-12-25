import { describe, expect, it } from "vitest";
import { bmpToPng, isBmp } from "../src/bmp";

/** Ein BMP mit 3 × 2 Bildpunkten und je Zeile 12 Byte (24 Bit) oder 16 (32 Bit); OS/2 schrieb den kurzen Kopf. */
const bmpWith = ({ core = false, compression = 0, height = 2, bits = 24, header = 40 } = {}): Uint8Array => {
  const start = core ? 26 : 54;
  const view = new DataView(new ArrayBuffer(start + (bits === 32 ? 32 : 24)));
  view.setUint16(0, 0x424d);
  view.setUint32(10, start, true);
  view.setUint32(14, core ? 12 : header, true);
  if (core) {
    for (const [at, value] of [
      [18, 3],
      [20, height],
      [24, 24],
    ] as const)
      view.setUint16(at, value, true);
  } else {
    view.setInt32(18, 3, true);
    view.setInt32(22, height, true);
    view.setUint16(28, bits, true);
    view.setUint32(30, compression, true);
  }
  return new Uint8Array(view.buffer);
};
const bmp = bmpWith();

/** Ein Browser, der das Bild so liest und dessen Zeichenfläche bis zu dieser Größe geht. */
const browser = ({ side = 10, limit = 100, png = "PNG" as string | null, empty = false } = {}) => {
  const log: string[] = [];
  const pixels = { filled: false };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillRect: () => {
        pixels.filled = canvas.width <= limit;
      },
      // Die Ecke vor dem Zeichnen, danach Streifen zu 64 Zeilen; nur im letzten ist etwas zu sehen.
      getImageData: (_x: number, top: number, width: number, height: number) => {
        const isShown = width === 1 ? pixels.filled : !empty && top + height === side;
        return { data: [9, 9, 9, isShown ? 255 : 0] };
      },
      clearRect: () => log.push("clear"),
      drawImage: () => log.push(`draw ${canvas.width}x${canvas.height}`),
    }),
    toBlob: (done: (blob: Blob | null) => void) => done(png === null ? null : new Blob([png])),
  };
  const win = {
    Blob,
    createImageBitmap: async () => ({ width: side, height: side, close: () => log.push("close") }),
    document: { createElement: () => canvas },
  } as unknown as Parameters<typeof bmpToPng>[1];
  return { win, log, canvas };
};

describe("a BMP as PNG", () => {
  it("is known by its first bytes", () => {
    expect([bmp, new Uint8Array([0x89, 0x50]), new Uint8Array(0)].map(isBmp)).toEqual([true, false, false]);
  });

  it("is drawn in full size, and the memory is given back", async () => {
    const { win, log, canvas } = browser();
    expect(new TextDecoder().decode(await bmpToPng(bmp, win))).toBe("PNG");
    expect(log).toEqual(["clear", "draw 10x10", "close"]);
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it("is refused where pixels are missing, also where the browser would read it", async () => {
    const whole = [bmp, bmpWith({ core: true }), bmpWith({ height: -2 })];
    for (const picture of [...whole, bmpWith({ compression: 3 }), bmpWith({ compression: 6 })]) {
      await bmpToPng(picture, browser().win);
      await expect(bmpToPng(picture.slice(0, -1), browser().win)).rejects.toThrow("shorter than its header");
    }
    for (const length of [2, 20, 30])
      await expect(bmpToPng(bmp.slice(0, length), browser().win)).rejects.toThrow();
  });

  it("is left to the browser where its length says nothing, as with a compression only OS/2 had", async () => {
    await bmpToPng(bmpWith({ compression: 4 }).slice(0, -1), browser().win);
  });

  // 3 × 2 Bildpunkte: Läufe, einzelne Farben, ein Sprung.
  const rows = [3, 7, 0, 0, 0, 3, 7, 7, 7, 0];
  it.each([
    ["with its end marker", [...rows, 0, 1], 1, true],
    ["without the marker, but with every row", rows, 1, true],
    ["that ends early, and says so", [2, 7, 0, 1], 1, true],
    ["that jumps to the last row", [0, 2, 0, 1, 3, 7], 1, true],
    ["whose single pixels are filled up to an even length", [0, 3, 7, 7, 7, 0, 0, 0, 3, 7], 1, true],
    ["that ends every row early, without the marker", [1, 7, 0, 0, 1, 7, 0, 0], 1, true],
    ["with 4 bits, two pixels a byte", [3, 7, 0, 0, 0, 3, 7, 7], 2, true],
    ["with 4 bits, cut off", [3, 7, 0, 0, 2, 7], 2, false],
    ["with 4 bits, cut off in single pixels", [0, 5, 7, 7, 7], 2, false],
    ["that jumps and goes on", [0, 2, 1, 1, 2, 7], 1, true],
    ["that jumps and is cut off", [0, 2, 1, 1, 1, 7], 1, false],
    ["without its data", [], 1, false],
    ["cut off in the first row", [2, 7], 1, false],
    ["cut off in the last row", [3, 7, 0, 0, 2, 7], 1, false],
    ["cut off in single pixels", rows.slice(0, -2), 1, false],
  ])("with run lengths %s", async (_, data, compression, isWhole) => {
    const picture = new Uint8Array([...bmpWith({ compression }).slice(0, 54), ...data]);
    const png = bmpToPng(picture, browser().win);
    if (isWhole) await png;
    else await expect(png).rejects.toThrow("shorter than its header");
  });

  it("is refused where the browser draws nothing, unless its header has an alpha mask", async () => {
    const transparent = (options: Parameters<typeof bmpWith>[0], mask: number) => {
      const picture = new Uint8Array([...bmpWith({ bits: 32, ...options }), ...new Uint8Array(100)]);
      new DataView(picture.buffer).setUint32(66, mask, true);
      return bmpToPng(picture, browser({ empty: true, side: 200, limit: 200 }).win);
    };
    await expect(transparent({}, 0xff000000)).rejects.toThrow("The browser drew nothing.");
    await expect(transparent({ compression: 3 }, 0xff000000)).rejects.toThrow("The browser drew nothing.");
    await expect(transparent({ compression: 6 }, 0)).rejects.toThrow("The browser drew nothing.");
    await transparent({ compression: 6 }, 0xff000000);
    await transparent({ compression: 3, header: 124 }, 0xff000000);
    await transparent({ compression: 3, header: 56 }, 0xff000000);
    await bmpToPng(bmp, browser({ side: 200, limit: 200 }).win);
  });

  it("is refused where the canvas stays empty without an error", async () => {
    const { win, log } = browser({ side: 101 });
    await expect(bmpToPng(bmp, win)).rejects.toThrow("No canvas for 101 × 101.");
    expect(log).toEqual(["clear", "close"]);
  });

  it("is refused where the browser gives no PNG", async () => {
    await expect(bmpToPng(bmp, browser({ png: null }).win)).rejects.toThrow("No PNG for 10 × 10.");
  });
});
