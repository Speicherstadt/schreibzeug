import { afterEach, describe, expect, it, vi } from "vitest";
import { withStandIns } from "./stand-ins";

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const svg = new TextEncoder().encode("<svg/>");
const png = new Uint8Array([1, 2, 3]);

describe("withStandIns", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives the converter a PNG for an SVG, also for one the browser cannot read, and leaves the rest", async () => {
    vi.spyOn(HTMLImageElement.prototype, "decode").mockRejectedValue(new Error("no picture"));
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["PNG"])));
    const standIns = await withStandIns({ "image1.svg": svg, "image2.png": png });
    expect(text(standIns?.media["image1.svg"])).toMatch(/^PNG.*image1\.svg$/);
    expect(standIns?.media["image2.png"]).toBe(png);
  });

  it("has nothing to do without an SVG", async () => {
    expect(await withStandIns({ "image2.png": png })).toBeNull();
  });

  // Ein Bild, das nicht lädt, kommt leer; daran bricht der Konverter ab, und nichts wird gespeichert.
  it("does not hide an SVG that did not load", async () => {
    expect(await withStandIns({ "image1.svg": new Uint8Array() })).toBeNull();
  });

  // x2t öffnet eine Datei mit EMF nicht zuverlässig (#528); lieber nicht speichern als eine, die nicht mehr aufgeht.
  it.each(["emf", "wmf"])("has none for the SVG of an %s", async (extension) => {
    const media = { "display2image1.svg": svg, [`display2image1.${extension}`]: png };
    expect(await withStandIns(media)).toBeNull();
  });
});
