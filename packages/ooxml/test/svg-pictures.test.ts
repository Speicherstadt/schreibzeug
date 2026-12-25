import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { standInFor, withOriginalPictures } from "../src";

const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
const png = (pixel: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, pixel, ...PNG_END]);

const svgExtension = (id: string) =>
  `<a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${id}"></asvg:svgBlip></a:ext>`;
const blip = (picture: string, svg: string) =>
  `<a:blip r:embed="${picture}"><a:extLst>${svgExtension(svg)}</a:extLst></a:blip>`;
const relationship = (id: string, target: string) =>
  `<Relationship Id="${id}" Type="image" Target="${target}"/>`;

/** Wie x2t ein Dokument schreibt, in dem jedes Bild ein Ersatz-PNG für ein SVG ist. */
const fromX2t = (parts: Record<string, string | Uint8Array>) =>
  zipSync(
    Object.fromEntries(
      Object.entries({
        "[Content_Types].xml": '<Types><Default  Extension="svg" ContentType="image/svg+xml"/></Types>',
        ...parts,
      }).map(([name, part]) => [name, typeof part === "string" ? strToU8(part) : part]),
    ),
  );
const read = (file: Uint8Array) =>
  Object.fromEntries(
    Object.entries(unzipSync(file)).map(([name, bytes]) => [
      name,
      /media\//.test(name) ? [...bytes] : strFromU8(bytes),
    ]),
  );

const svg = strToU8("<svg/>");

describe("withOriginalPictures", () => {
  it("puts the SVG back and calls the PNG beside it a PNG", () => {
    const standIn = standInFor("image1.svg", png(1));
    const file = fromX2t({
      "word/document.xml": blip("rId6", "rId7"),
      "word/_rels/document.xml.rels":
        relationship("rId6", "media/image1.svg") + relationship("rId7", "media/media1.svg"),
      "word/media/image1.svg": standIn,
      "word/media/media1.svg": standIn,
    });
    expect(read(withOriginalPictures(file, { "image1.svg": svg }))).toEqual({
      "[Content_Types].xml":
        '<Types><Default Extension="png" ContentType="image/png"/><Default  Extension="svg" ContentType="image/svg+xml"/></Types>',
      "word/document.xml": blip("rId6", "rId7"),
      "word/_rels/document.xml.rels":
        relationship("rId6", "media/image1.png") + relationship("rId7", "media/media1.svg"),
      "word/media/image1.png": [...png(1)],
      "word/media/media1.svg": [...svg],
    });
  });

  it("tells pictures apart that look the same", () => {
    const [first, second] = [strToU8("<svg>1</svg>"), strToU8("<svg>2</svg>")];
    const file = fromX2t({
      "ppt/media/media1.svg": standInFor("image2.svg", png(1)),
      "ppt/media/media2.svg": standInFor("image1.svg", png(1)),
    });
    expect(read(withOriginalPictures(file, { "image1.svg": first, "image2.svg": second }))).toMatchObject({
      "ppt/media/media1.svg": [...second],
      "ppt/media/media2.svg": [...first],
    });
  });

  it("names the PNG in every part that shows it", () => {
    const relations =
      relationship("rId2", "../media/image1.svg") + relationship("rId3", "../media/media1.svg");
    const standIn = standInFor("image1.svg", png(1));
    const file = fromX2t({
      "ppt/slides/_rels/slide1.xml.rels": relations,
      "ppt/slides/_rels/slide2.xml.rels": relations,
      "ppt/media/image1.svg": standIn,
      "ppt/media/media1.svg": standIn,
    });
    const named = relationship("rId2", "../media/image1.png") + relationship("rId3", "../media/media1.svg");
    expect(read(withOriginalPictures(file, { "image1.svg": svg }))).toMatchObject({
      "ppt/slides/_rels/slide1.xml.rels": named,
      "ppt/slides/_rels/slide2.xml.rels": named,
    });
  });

  it("leaves every other picture as it is", () => {
    const file = fromX2t({
      "xl/media/image1.svg": svg,
      "xl/media/image2.png": standInFor("image1.svg", png(1)),
    });
    expect(read(withOriginalPictures(file, { "image1.svg": svg }))).toEqual(read(file));
  });
});
