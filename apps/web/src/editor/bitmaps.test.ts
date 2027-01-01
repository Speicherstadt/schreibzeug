import type { Converter, MediaFiles } from "@schreibzeug/editor-core";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { insertable, withoutBitmaps } from "./bitmaps";

const bmp = strToU8("BM gut");
const broken = strToU8("BM kaputt");
const png = strToU8("PNG");
const { converted } = vi.hoisted(() => ({ converted: vi.fn() }));
const REASON = /BMP-Bild ist unvollständig oder zu groß/;

vi.mock("@schreibzeug/editor-core", () => ({
  isBmp: ([first, second]: Uint8Array) => first === 0x42 && second === 0x4d,
  bmpToPng: async (bytes: Uint8Array) => {
    converted();
    if (new TextDecoder().decode(bytes).includes("kaputt")) throw new Error("not decoded");
    return png;
  },
}));

/** Ein Konverter, der an einem BMP abbricht wie x2t und sich merkt, was er bekam. */
const x2t = ({ abortsOn = "BM" } = {}) => {
  const got: { bytes: Uint8Array; media: MediaFiles }[] = [];
  const take = async (
    bytes: Uint8Array,
    media: MediaFiles = {},
  ): Promise<{ bytes: Uint8Array; media: MediaFiles }> => {
    got.push({ bytes, media });
    const pictures = [...Object.values(media), ...Object.values(bytes[0] === 0x50 ? unzipSync(bytes) : {})];
    if (pictures.some((picture) => new TextDecoder().decode(picture).startsWith(abortsOn)))
      throw new Error("Aborted(missing function)");
    return { bytes, media };
  };
  const terminate = vi.fn();
  const converter: Converter = {
    convert: (bytes, _from, _to, media) => take(bytes, media),
    renderPdf: async (bytes, _commands, _fonts, media) => (await take(bytes, media)).bytes,
    writePdfA: async (bytes, _changes, _fonts, media) => (await take(bytes, media)).bytes,
    applyPdfChanges: async (bytes, _changes, media) => (await take(bytes, media)).bytes,
    terminate,
  };
  return { converter: withoutBitmaps(converter), got, terminate };
};

const docx = (picture: Uint8Array) =>
  zipSync({ "word/media/bild.bmp": picture, "word/a.xml": strToU8("<a/>") });

afterEach(() => vi.clearAllMocks());

describe("a converter that gets no BMP", () => {
  it("gets a PNG in the file it opens, under the same name", async () => {
    const { converter, got } = x2t();
    await converter.convert(docx(bmp), "docx", "bin");
    expect(unzipSync(got[0]?.bytes ?? new Uint8Array())["word/media/bild.bmp"]).toEqual(png);
  });

  it("gets a PNG beside the document, for a file and for every kind of PDF", async () => {
    const { converter, got } = x2t();
    const media = { "a.bmp": bmp, "b.jpg": strToU8("JPEG") };
    const bin = strToU8("DOCY");
    await converter.convert(bin, "bin", "docx", media);
    await converter.renderPdf(bin, bin, [], media);
    await converter.writePdfA(bin, null, [], media);
    await converter.applyPdfChanges(bin, bin, media);
    expect(got.map((job) => job.media)).toEqual(Array(4).fill({ "a.bmp": png, "b.jpg": media["b.jpg"] }));
  });

  it("says why, where the browser cannot read the BMP and the document needs it", async () => {
    const { converter } = x2t();
    await expect(converter.convert(docx(broken), "docx", "bin")).rejects.toThrow(REASON);
    await expect(converter.convert(bmp, "bin", "docx", { "a.bmp": broken })).rejects.toThrow(REASON);
  });

  it("goes on where the document does not need it, and keeps the converter's own reasons", async () => {
    const { converter } = x2t({ abortsOn: "HEIC" });
    await converter.convert(strToU8("DOCY"), "bin", "docx", { "gelöscht.bmp": broken });
    const heic = converter.convert(strToU8("DOCY"), "bin", "docx", { "a.heic": strToU8("HEIC") });
    await expect(heic).rejects.toThrow("Aborted(missing function)");
  });

  it("leaves a broken archive to the converter", async () => {
    const { converter, got } = x2t({ abortsOn: "?" });
    const archive = docx(bmp).slice(0, 60);
    await expect(converter.convert(archive, "docx", "bin")).rejects.toThrow();
    expect(got[0]?.bytes).toBe(archive);
  });

  it("does not start again after it was closed", async () => {
    const { converter, got, terminate } = x2t();
    const opening = converter.convert(docx(bmp), "docx", "bin");
    converter.terminate();
    await expect(opening).rejects.toThrow("The converter was closed.");
    expect(terminate).toHaveBeenCalledOnce();
    expect(got).toEqual([]);
  });

  it("does not go on to the next BMP after it was closed, for each can take seconds", async () => {
    const { converter } = x2t();
    const opening = converter.convert(zipSync({ "a.bmp": bmp, "b.bmp": bmp, "c.bmp": bmp }), "docx", "bin");
    converter.terminate();
    await expect(opening).rejects.toThrow("The converter was closed.");
    expect(converted).toHaveBeenCalledOnce();
  });

  it.each([
    ["it could read", bmp],
    ["it could not read", broken],
  ])("lets the page answer after a BMP %s, so that it can be closed", async (_, first) => {
    const { converter } = x2t();
    const opening = converter.convert(zipSync({ "a.bmp": first, "b.bmp": bmp }), "docx", "bin");
    setTimeout(converter.terminate);
    await expect(opening).rejects.toThrow("The converter was closed.");
    expect(converted).toHaveBeenCalledOnce();
  });
});

describe("a picture to insert", () => {
  it("is a PNG instead of a BMP, and everything else as it is", async () => {
    const jpeg = strToU8("JPEG");
    expect(await insertable(bmp)).toBe(png);
    expect(await insertable(jpeg)).toBe(jpeg);
    await expect(insertable(broken)).rejects.toThrow(REASON);
  });
});
