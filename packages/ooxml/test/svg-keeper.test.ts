import { strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { MAX_UNZIPPED_BYTES, newSvgKeeper } from "../src";
import { blip, jpeg, pack, png, relationship, relationships, svg } from "./svg-parts";

/** Eine .docx mit diesem Bild neben dem SVG. */
const fileWith = (picture: Uint8Array) =>
  pack({
    "word/document.xml": blip("rId4", "rId5"),
    "word/_rels/document.xml.rels": relationships(
      relationship("rId4", "media/bild.png"),
      relationship("rId5", "media/symbol.svg"),
    ),
    "word/media/bild.png": picture,
    "word/media/symbol.svg": svg,
  });

describe("newSvgKeeper", () => {
  it("shows the picture beside an SVG under its name, and gives back the SVG for saving", () => {
    for (const picture of [png(1), jpeg]) {
      const keeper = newSvgKeeper();
      const opened = { "image1.svg": svg, "image2.png": png(2) };
      const shown = keeper.shown(fileWith(picture), opened);
      expect(shown).toEqual({ "image1.svg": picture, "image2.png": png(2) });
      expect(keeper.originals({ ...shown, "neu.png": png(3) })).toEqual({ ...opened, "neu.png": png(3) });
    }
  });

  it("shows no SVG in the place of an SVG, also when the file names one as the picture beside it", () => {
    const shown = newSvgKeeper().shown(fileWith(strToU8("<svg><script/></svg>")), { "image1.svg": svg });
    expect(shown).toEqual({ "image1.svg": svg });
  });

  it("leaves an SVG alone that has no picture beside it", () => {
    const keeper = newSvgKeeper();
    const media = { "image1.svg": strToU8("<svg>allein</svg>") };
    expect(keeper.shown(fileWith(png(1)), media)).toEqual(media);
    expect(keeper.originals(media)).toEqual(media);
  });

  // Jeder Name wird im Browser ein eigenes Bild: 200 SVG neben einem PNG von 1 MB wären 200 MB aus einer Datei von 1 MB.
  it("shows a picture beside many SVG only as often as the unpacked file may be large", () => {
    const large = new Uint8Array(1024 * 1024);
    large.set(png());
    const names = Array.from({ length: 200 }, (_, index) => `image${index + 1}.svg`);
    const svgs = Object.fromEntries(names.map((name) => [name, strToU8(`<svg>${name}</svg>`)]));
    const file = pack({
      "word/document.xml": names.map((_, index) => blip("rId0", `rId${index + 1}`)).join(""),
      "word/_rels/document.xml.rels": relationships(
        relationship("rId0", "media/bild.png"),
        ...names.map((name, index) => relationship(`rId${index + 1}`, `media/${name}`)),
      ),
      "word/media/bild.png": large,
      ...Object.fromEntries(names.map((name) => [`word/media/${name}`, svgs[name] ?? svg])),
    });
    const keeper = newSvgKeeper();
    const shown = keeper.shown(file, svgs);
    const pictures = Object.values(shown).filter(({ length }) => length === large.length);
    expect(shown["image1.svg"]).toEqual(large);
    expect(pictures.length * large.length).toBeLessThanOrEqual(MAX_UNZIPPED_BYTES);
    expect(keeper.originals(shown)).toEqual(svgs);
  });

  it("gives a PDF the picture beside an SVG, and never an SVG", () => {
    const media = { "image1.svg": png(1), "image2.svg": svg, "image3.png": png(3) };
    const { "image2.svg": empty, ...others } = newSvgKeeper().forPdf(media);
    expect(others).toEqual({ "image1.svg": png(1), "image3.png": png(3) });
    expect(empty?.subarray(0, 8)).toEqual(png());
  });
});
