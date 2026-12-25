import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { svgFallbacks, withSvgStandIns } from "../src";

const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
const png = (...pixels: number[]) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...pixels, ...PNG_END]);
const svg = strToU8("<svg/>");

const reference = (id: string, end = "/>") =>
  `<a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${id}"${end}</a:ext>`;
/** Ein Bild mit SVG, wie x2t es schreibt. */
const blip = (picture: string, beside: string) =>
  `<a:blip r:embed="${picture}"><a:extLst>${reference(beside, "></asvg:svgBlip>")}</a:extLst></a:blip>`;
const relationship = (id: string, target: string, more = "") =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"${more}/>`;
const relationships = (...inner: string[]) => `<Relationships>${inner.join("")}</Relationships>`;

type Parts = Record<string, string | Uint8Array>;
const pack = (parts: Parts) =>
  zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, part]) => [name, typeof part === "string" ? strToU8(part) : part]),
    ),
  );
const read = (file: Uint8Array) =>
  Object.fromEntries(
    Object.entries(unzipSync(file)).map(([name, bytes]) => [
      name,
      /media\//.test(name) ? [...bytes] : strFromU8(bytes),
    ]),
  );

/** Was nach dem Speichern in der Datei steht; `parts` ist sie, wie x2t sie aus den Ersatzbildern macht. */
const saved = (
  media: Record<string, Uint8Array>,
  parts: (standIns: Record<string, Uint8Array>) => Parts,
  fallbacks: Parameters<typeof withSvgStandIns>[1] = [],
) => {
  const standIns = withSvgStandIns(media, fallbacks);
  if (!standIns) throw new Error("No SVG.");
  return read(standIns.restore(pack(parts(standIns.media))));
};
const at = (standIns: Record<string, Uint8Array>, name: string) => standIns[name] ?? new Uint8Array();

describe("withSvgStandIns", () => {
  it("puts the SVG back, with the PNG beside it that was in the file", () => {
    const parts = saved(
      { "image1.svg": svg },
      (standIns) => ({
        "word/document.xml": blip("rId6", "rId7"),
        "word/_rels/document.xml.rels": relationships(
          relationship("rId6", "media/image1.svg"),
          relationship("rId7", "media/media1.svg"),
        ),
        "word/media/image1.svg": at(standIns, "image1.svg"),
        "word/media/media1.svg": at(standIns, "image1.svg"),
      }),
      [
        { svg: strToU8("<svg>anders</svg>"), png: png(1) },
        { svg, png: png(2) },
      ],
    );
    expect(parts).toEqual({
      "word/document.xml": blip("rId6", "rId7"),
      "word/_rels/document.xml.rels": relationships(
        relationship("rId6", "media/image1.png"),
        relationship("rId7", "media/media1.svg"),
      ),
      "word/media/image1.png": [...png(2)],
      "word/media/media1.svg": [...svg],
    });
  });

  it("tells pictures apart whose PNG is the same", () => {
    const [first, second] = [strToU8("<svg>1</svg>"), strToU8("<svg>2</svg>")];
    const parts = saved({ "image1.svg": first, "image2.svg": second }, (standIns) => ({
      "ppt/media/media1.svg": at(standIns, "image2.svg"),
      "ppt/media/media2.svg": at(standIns, "image1.svg"),
    }));
    expect(parts).toEqual({ "ppt/media/media1.svg": [...second], "ppt/media/media2.svg": [...first] });
  });

  // x2t verweist auf das SVG nur beim ersten eigenen Bild; auf der zweiten Folie fehlt sogar die Beziehung.
  it("refers to the SVG wherever the picture is: again, as a fill, with other settings", () => {
    const parts = saved({ "image1.svg": svg }, (standIns) => ({
      "ppt/slides/slide1.xml": '<a:blip r:embed="rId2"></a:blip><a:blip r:embed="rId9"></a:blip>',
      "ppt/slides/_rels/slide1.xml.rels": relationships(
        relationship("rId2", "../media/image1.svg"),
        relationship("rId3", "../media/media1.svg"),
      ),
      "ppt/slides/slide2.xml":
        '<a:blip r:embed="rId2"/><a:blip r:embed="rId2"><a:alphaModFix amt="50"/><a:extLst><a:ext uri="{andere}"/></a:extLst></a:blip>',
      "ppt/slides/_rels/slide2.xml.rels": relationships(relationship("rId2", "../media/image1.svg")),
      "ppt/media/image1.svg": at(standIns, "image1.svg"),
      "ppt/media/media1.svg": at(standIns, "image1.svg"),
    }));
    expect(parts).toMatchObject({
      "ppt/slides/slide1.xml": `<a:blip r:embed="rId2"><a:extLst>${reference("rId3")}</a:extLst></a:blip><a:blip r:embed="rId9"></a:blip>`,
      "ppt/slides/slide2.xml": `<a:blip r:embed="rId2"><a:extLst>${reference("rId2svg")}</a:extLst></a:blip><a:blip r:embed="rId2"><a:alphaModFix amt="50"/><a:extLst><a:ext uri="{andere}"/>${reference("rId2svg")}</a:extLst></a:blip>`,
      "ppt/slides/_rels/slide2.xml.rels": relationships(
        relationship("rId2", "../media/image1.png"),
        relationship("rId2svg", "../media/media1.svg"),
      ),
    });
  });

  it("leaves the address of a link and every other picture as they are", () => {
    const link = relationship("rId8", "https://example.org/media/image1.svg", ' TargetMode="External"');
    const parts = saved({ "image1.svg": svg }, (standIns) => ({
      "word/_rels/document.xml.rels": relationships(relationship("rId6", "media/image1.svg"), link),
      "word/media/image1.svg": at(standIns, "image1.svg"),
      "word/media/media1.svg": at(standIns, "image1.svg"),
      "word/media/image2.png": png(7),
    }));
    expect(parts["word/_rels/document.xml.rels"]).toContain(link);
    expect(parts["word/media/image2.png"]).toEqual([...png(7)]);
  });

  it("saves nothing when the converter puts a stand-in elsewhere or leaves out the SVG", () => {
    for (const path of ["xl/anders/image1.svg", "xl/media/image1.svg"])
      expect(() =>
        saved({ "image1.svg": svg }, (standIns) => ({ [path]: at(standIns, "image1.svg") })),
      ).toThrow("The converter");
  });

  it("packs an SVG that replaces a PNG, which did not pack", () => {
    const long = strToU8(`<svg>${"<path/>".repeat(20_000)}</svg>`);
    const noise = png(...Array.from({ length: 2000 }, (_, index) => (index * index * 31 + index * 17) % 251));
    const standIns = withSvgStandIns({ "image1.svg": long }, [{ svg: long, png: noise }]);
    const standIn = at(standIns?.media ?? {}, "image1.svg");
    const file = pack({ "word/media/image1.svg": standIn, "word/media/media1.svg": standIn });
    expect(standIns?.restore(file).length).toBeLessThan(10_000);
  });

  it("has nothing to do without an SVG", () => {
    expect(withSvgStandIns({ "image2.png": png(1) }, [])).toBeNull();
  });

  // Ein Bild, das nicht lädt, kommt leer; daran bricht der Konverter ab, und nichts wird gespeichert.
  it("does not hide an SVG that did not load", () => {
    expect(withSvgStandIns({ "image1.svg": new Uint8Array() }, [])).toBeNull();
  });

  // x2t öffnet eine Datei mit EMF nicht zuverlässig (#528); lieber nicht speichern als eine, die nicht mehr aufgeht.
  it.each(["emf", "wmf"])("has none for the SVG of an %s", (extension) => {
    const media = { "display2image1.svg": svg, [`display2image1.${extension}`]: png(1) };
    expect(withSvgStandIns(media, [])).toBeNull();
  });
});

describe("svgFallbacks", () => {
  const file = (relations: string, xml: string) =>
    pack({
      "ppt/slides/slide1.xml": xml,
      "ppt/slides/_rels/slide1.xml.rels": relations,
      "ppt/media/symbol.png": png(1),
      "ppt/media/foto.png": png(2),
      "ppt/media/symbol.svg": svg,
    });
  const both = (picture: string, beside: string) =>
    relationships(relationship("rId4", picture), relationship("rId5", beside));

  it.each([
    ["a relative path", both("../media/symbol.png", "../media/symbol.svg")],
    ["a path from the root", both("/ppt/media/symbol.png", "/ppt/media/symbol.svg")],
  ])("finds the PNG beside an SVG by %s", (_case, relations) => {
    const xml = `<a:blip r:embed="rId9"/><a:blip xmlns:r="r" r:embed="rId4" cstate="print"><a:extLst>${reference("rId5")}</a:extLst></a:blip>`;
    expect(svgFallbacks(file(relations, xml))).toEqual([{ svg, png: png(1) }]);
  });

  it("finds none where no SVG is beside a picture, or outside the file", () => {
    const relations = both("../media/symbol.png", "../media/symbol.svg");
    expect(svgFallbacks(file(relations, '<a:blip r:embed="rId4"></a:blip>'))).toEqual([]);
    const outside = relationships(
      relationship("rId4", "https://example.org/a.png", ' TargetMode="External"'),
      relationship("rId5", "../media/symbol.svg"),
    );
    expect(svgFallbacks(file(outside, blip("rId4", "rId5")))).toEqual([]);
  });

  it("leaves a file it cannot read to the converter", () => {
    expect(svgFallbacks(strToU8("keine Office-Datei"))).toEqual([]);
  });

  it("reads a part with many unfinished tags in linear time", () => {
    const relations = `${both("../media/symbol.png", "../media/symbol.svg")}${"<Relationship ".repeat(200_000)}`;
    const start = performance.now();
    svgFallbacks(file(relations, "<a:blip ".repeat(200_000)));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
