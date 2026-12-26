import { strFromU8, strToU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { hasPlaceholder, keepPictures, newKeeper, withoutPreviewKeys } from "../src";
import { jpeg, pack, png, relationship, relationships, svg } from "./svg-parts";

/* Bilder in Formaten, die x2t verliert, verkleinert oder nicht lesen kann (#552). */

const RELATIONS = "word/_rels/document.xml.rels";
const tiff = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 2, 3]);
const pict = new Uint8Array(600).fill(3, 512);

const holding = (pictures: Record<string, Uint8Array>, more: Record<string, Uint8Array> = {}) =>
  pack({
    "[Content_Types].xml": '<Types><Default Extension="jpg" ContentType="image/jpeg"/></Types>',
    [RELATIONS]: relationships(
      ...Object.keys(pictures).map((name, index) => relationship(`rId${index}`, `media/${name}`)),
    ),
    ...Object.fromEntries(Object.entries(pictures).map(([name, bytes]) => [`word/media/${name}`, bytes])),
    ...more,
  });
const mediaOf = (file: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(file)).filter(([name]) => name.includes("/media/")));
/** x2t, das aus jedem Bild ein JPEG macht. */
const drawing = () =>
  vi.fn(async (docx: Uint8Array) =>
    Object.fromEntries(
      Object.keys(mediaOf(docx)).map((_, index) => [
        `image${index + 1}.jpg`,
        new Uint8Array([...jpeg, index]),
      ]),
    ),
  );

describe("keepPictures", () => {
  it("leaves a file alone whose pictures the converter copies", () => {
    const webp = strToU8("RIFF....WEBPVP8 ");
    const spaced = strToU8("\ufeff\n <?xml version='1.0'?><svg/>");
    const file = holding({
      "a.png": png(),
      "b.jpg": jpeg,
      "c.gif": strToU8("GIF89a"),
      "d.webp": webp,
      "e.svg": svg,
      "f.svg": spaced,
      "g.bmp": strToU8("BM123"),
    });
    expect(keepPictures(file).file).toBe(file);
  });

  it("puts a placeholder only where a picture is, not for a film or a file nobody refers to", () => {
    const file = holding({ "a.pict": pict }, { "word/media/film.mp4": pict, "word/other.pict": pict });
    const before = unzipSync(file);
    const after = unzipSync(keepPictures(file).file);
    expect(Object.keys(after).filter((name) => hasPlaceholder({ x: after[name] ?? pict }))).toEqual([
      "word/media/a.pict",
    ]);
    expect(after["word/media/film.mp4"]).toEqual(before["word/media/film.mp4"]);
  });
});

describe("newKeeper", () => {
  it("shows what the converter draws, and puts the original back under its own type", async () => {
    const draw = drawing();
    const keeper = newKeeper(draw);
    const kept = await keeper.keep(holding({ "scan.tif": tiff, "foto.png": png(1), "alt.pict": pict }));
    const media = mediaOf(kept);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(hasPlaceholder({ x: media["word/media/scan.tif"] ?? tiff })).toBe(false);
    expect(media["word/media/scan.tif"]?.subarray(0, 6)).toEqual(new Uint8Array([...jpeg, 0]));
    const saved = holding({
      "image1.jpg": media["word/media/scan.tif"] ?? tiff,
      "image2.png": media["word/media/alt.pict"] ?? pict,
    });
    const parts = unzipSync(keeper.restore(saved, {}));
    expect(parts["word/media/image1.tiff"]).toEqual(tiff);
    expect(parts["word/media/image2.pict"]).toEqual(pict);
    expect(strFromU8(parts[RELATIONS] ?? pict)).toContain('Target="media/image1.tiff"');
    const types = strFromU8(parts["[Content_Types].xml"] ?? pict);
    for (const type of ["image/tiff", "image/pict"]) expect(types).toContain(`ContentType="${type}"`);
  });

  it("takes a placeholder when the converter cannot draw the picture", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const keeper = newKeeper(async () => Promise.reject(new Error("x2t stopped")));
    const media = mediaOf(await keeper.keep(holding({ "scan.tif": tiff })));
    expect(hasPlaceholder(media)).toBe(true);
    const parts = unzipSync(
      keeper.restore(holding({ "image1.png": media["word/media/scan.tif"] ?? tiff }), media),
    );
    expect(parts["word/media/image1.tiff"]).toEqual(tiff);
    warn.mockRestore();
  });

  it("does not take a picture for a preview that looks different", async () => {
    const keeper = newKeeper(drawing());
    const preview = mediaOf(await keeper.keep(holding({ "scan.tif": tiff })))["word/media/scan.tif"] ?? tiff;
    const forged = preview.slice();
    forged[5] = 99;
    const saved = holding({ "image1.jpg": forged });
    expect(mediaOf(keeper.restore(saved, {}))).toEqual({ "word/media/image1.jpg": forged });
  });

  it("leaves the key behind a preview only in the document it belongs to", async () => {
    const keeper = newKeeper(drawing());
    const preview = mediaOf(await keeper.keep(holding({ "scan.tif": tiff })))["word/media/scan.tif"] ?? tiff;
    const media = { "image1.jpg": preview, "image2.png": png(1) };
    const plain = { "image1.jpg": new Uint8Array([...jpeg, 0]), "image2.png": png(1) };
    expect(keeper.pictures(media)).toEqual(media);
    expect(newKeeper(drawing()).pictures(media)).toEqual(plain);
    expect(withoutPreviewKeys(media)).toEqual(plain);
  });

  it("asks the converter for nothing and keeps the same bytes when there is nothing to keep", async () => {
    const draw = drawing();
    const keeper = newKeeper(draw);
    const file = holding({ "foto.png": png(1) });
    expect(await keeper.keep(file)).toBe(file);
    expect(keeper.restore(file, {})).toBe(file);
    expect(draw).not.toHaveBeenCalled();
  });
});

describe("a file inside the document", () => {
  const bmp = strToU8("BM and the rest of it");
  const around = (inside: Uint8Array) => pack({ "word/embeddings/tabelle.xlsx": inside });
  const insideOf = (file: Uint8Array) => unzipSync(file)["word/embeddings/tabelle.xlsx"] ?? new Uint8Array();

  it("gets placeholders too, also for a BMP, and all of them back", async () => {
    const keeper = newKeeper(drawing());
    const inside = holding({ "a.bmp": bmp, "b.tif": tiff });
    const kept = insideOf(await keeper.keep(around(inside)));
    expect(Object.values(mediaOf(kept)).every((picture) => hasPlaceholder({ picture }))).toBe(true);
    expect(mediaOf(insideOf(keeper.restore(around(kept), {})))).toEqual({
      "word/media/a.bmp": bmp,
      "word/media/b.tiff": tiff,
    });
  });

  it("stays as it is when it holds none or cannot be read", () => {
    const broken = holding({ "a.bmp": bmp }).slice(0, -30);
    for (const inside of [holding({ "a.png": png() }), broken, strToU8("PK\u0003\u0004")]) {
      const file = around(inside);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(keepPictures(file).file).toBe(file);
      warn.mockRestore();
    }
  });
});
