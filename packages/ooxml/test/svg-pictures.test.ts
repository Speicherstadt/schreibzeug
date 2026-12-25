import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { type SvgFallbacks, svgFallbacks, withSvgStandIns } from "../src";

const png = (...pixels: number[]) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...pixels]);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]);
const svg = strToU8("<svg/>");
/** Die Bilder neben den SVG, wie `svgFallbacks` sie findet. */
const beside = (...pairs: [svg: Uint8Array, picture: Uint8Array][]): SvgFallbacks =>
  new Map(pairs.map(([one, picture]) => [strFromU8(one, true), picture]));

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
  fallbacks = beside(),
) => {
  const standIns = withSvgStandIns(media, fallbacks);
  if (!standIns) throw new Error("No SVG.");
  return read(standIns.restore(pack(parts(standIns.media))));
};
const at = (standIns: Record<string, Uint8Array>, name: string) => standIns[name] ?? new Uint8Array();
/** x2t legt jedes Ersatzbild zweimal ab: für das Bild und für das SVG daneben. */
const twice = (standIns: Record<string, Uint8Array>) => ({
  "word/media/image1.svg": at(standIns, "image1.svg"),
  "word/media/media1.svg": at(standIns, "image1.svg"),
});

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
      beside([strToU8("<svg>anders</svg>"), png(1)], [svg, png(2)]),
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
    const link = ["https://example.org/media/image1.svg", "media/image1.svg"]
      .map((target, index) => relationship(`rId${index + 8}`, target, ' TargetMode="External"'))
      .join("");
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

  // In einem Diagramm schreibt x2t zwei Leerzeichen; ohne den Verweis wäre das SVG beim nächsten Speichern weg.
  it("refers to the SVG in a chart", () => {
    const parts = saved({ "image1.svg": svg }, (standIns) => ({
      "xl/charts/chart1.xml": '<a:blip  r:embed="rId1"/>',
      "xl/charts/_rels/chart1.xml.rels": relationships(relationship("rId1", "../media/image1.svg")),
      "xl/media/image1.svg": at(standIns, "image1.svg"),
      "xl/media/media1.svg": at(standIns, "image1.svg"),
    }));
    expect(parts["xl/charts/chart1.xml"]).toContain("svgBlip");
    expect(parts["xl/charts/chart1.xml"]).toContain('r:embed="rId1svg"');
  });

  it("keeps a JPEG beside the SVG, under its own name", () => {
    const parts = saved(
      { "image1.svg": svg },
      (standIns) => ({
        "word/_rels/document.xml.rels": relationships(relationship("rId6", "media/image1.svg")),
        "word/media/image1.svg": at(standIns, "image1.svg"),
        "word/media/media1.svg": at(standIns, "image1.svg"),
      }),
      beside([svg, jpeg]),
    );
    expect(parts["word/media/image1.jpeg"]).toEqual([...jpeg]);
    expect(parts["word/_rels/document.xml.rels"]).toContain('Target="media/image1.jpeg"');
  });

  // Er soll nur kopieren: An Fremdem könnte er zeichnen und abstürzen, und ein großes Bild bekäme er für jedes SVG.
  it("gives the converter nothing of the file, only a small PNG", () => {
    for (const picture of [png(...new Uint8Array(5000)), strToU8("<svg>anders</svg>")]) {
      const standIn = at(
        withSvgStandIns({ "image1.svg": svg }, beside([svg, picture]))?.media ?? {},
        "image1.svg",
      );
      expect([...standIn.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(standIn.length).toBeLessThan(200);
    }
  });

  it("puts an empty PNG beside the SVG when something else was there", () => {
    const parts = saved({ "image1.svg": svg }, twice, beside([svg, strToU8("<svg>anders</svg>")]));
    expect(parts["word/media/image1.png"]?.slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("puts a picture that is beside many SVG into the file once", () => {
    const shared = png(5);
    const [first, second] = [strToU8("<svg>1</svg>"), strToU8("<svg>2</svg>")];
    const parts = saved(
      { "image1.svg": first, "image2.svg": second },
      (standIns) => ({
        "word/_rels/document.xml.rels": relationships(
          relationship("rId1", "media/image1.svg"),
          relationship("rId2", "media/image2.svg"),
        ),
        "word/media/image1.svg": at(standIns, "image1.svg"),
        "word/media/media1.svg": at(standIns, "image1.svg"),
        "word/media/image2.svg": at(standIns, "image2.svg"),
        "word/media/media2.svg": at(standIns, "image2.svg"),
      }),
      beside([first, shared], [second, shared]),
    );
    expect(Object.keys(parts).filter((name) => name.includes("/media/"))).toEqual([
      "word/media/media1.svg",
      "word/media/media2.svg",
      "word/media/image1.png",
    ]);
    expect(parts["word/_rels/document.xml.rels"]).toBe(
      relationships(
        relationship("rId1", "media/image1.png"),
        relationship("rId2", "media/image1.png"),
        relationship("rId1svg", "media/media1.svg"),
        relationship("rId2svg", "media/media2.svg"),
      ),
    );
  });

  // Im eigenen Netz ohne HTTPS gibt es `crypto.randomUUID` nicht.
  it("works without HTTPS", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(() => withSvgStandIns({ "image1.svg": svg }, beside())).not.toThrow();
    vi.unstubAllGlobals();
  });

  it("takes no picture of the file for a stand-in, not even an earlier one", () => {
    const earlier = at(withSvgStandIns({ "image1.svg": svg }, beside())?.media ?? {}, "image1.svg");
    const parts = saved({ "image1.svg": svg }, (standIns) => ({
      "word/media/image1.svg": at(standIns, "image1.svg"),
      "word/media/media1.svg": at(standIns, "image1.svg"),
      "word/media/image2.png": earlier,
    }));
    expect(parts["word/media/image2.png"]).toEqual([...earlier]);
  });

  it.each(["charts/_rels/chart1.xml.rels", "diagrams/_rels/data1.xml.rels", "slides/_rels/slide1.xml.rels"])(
    "saves nothing when the converter left out a picture that %s names",
    (relations) => {
      const parts = (standIns: Record<string, Uint8Array>) => ({
        [`ppt/${relations}`]: relationships(relationship("rId1", "../media/image9.png")),
        "ppt/media/image1.svg": at(standIns, "image1.svg"),
        "ppt/media/media1.svg": at(standIns, "image1.svg"),
      });
      expect(() => saved({ "image1.svg": svg }, parts)).toThrow("left out ppt/media/image9.png");
      expect(() =>
        saved({ "image1.svg": svg }, (standIns) => ({ ...parts(standIns), "ppt/media/image9.png": png(1) })),
      ).not.toThrow();
    },
  );

  it("packs an SVG that replaces a PNG, which did not pack", () => {
    const long = strToU8(`<svg>${"<path/>".repeat(20_000)}</svg>`);
    const noise = png(...crypto.getRandomValues(new Uint8Array(4000)));
    const standIns = withSvgStandIns({ "image1.svg": long }, beside([long, noise]));
    const standIn = at(standIns?.media ?? {}, "image1.svg");
    const file = pack({ "word/media/image1.svg": standIn, "word/media/media1.svg": standIn });
    expect(standIns?.restore(file).length).toBeLessThan(10_000);
  });

  it("has nothing to do without an SVG", () => {
    expect(withSvgStandIns({ "image2.png": png(1) }, beside())).toBeNull();
  });

  // Ein Bild, das nicht lädt, kommt leer; daran bricht der Konverter ab, und nichts wird gespeichert.
  it("does not hide an SVG that did not load", () => {
    expect(withSvgStandIns({ "image1.svg": new Uint8Array() }, beside())).toBeNull();
  });

  // x2t öffnet eine Datei mit EMF nicht zuverlässig (#528); lieber nicht speichern als eine, die nicht mehr aufgeht.
  it.each(["emf", "wmf"])("has none for the SVG of an %s", (extension) => {
    const media = { "display2image1.svg": svg, [`display2image1.${extension}`]: png(1) };
    expect(withSvgStandIns(media, beside())).toBeNull();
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
    [
      "other names and quotes",
      "<p:Relationships><p:Relationship Target='../media/symbol.png' Id='rId4' /><p:Relationship Target='../media/symbol.svg' Id='rId5' /></p:Relationships>",
    ],
  ])("finds the PNG beside an SVG by %s", (_case, relations) => {
    const xml = `<a:blip r:embed="rId9"/><a:blip xmlns:r="r" r:embed="rId4" cstate="print"><a:extLst>${reference("rId5")}</a:extLst></a:blip>`;
    expect(svgFallbacks(file(relations, xml))).toEqual(beside([svg, png(1)]));
  });

  it("finds none where no SVG is beside a picture, or outside the file", () => {
    const relations = both("../media/symbol.png", "../media/symbol.svg");
    expect(svgFallbacks(file(relations, '<a:blip r:embed="rId4"></a:blip>'))).toEqual(beside());
    const outside = relationships(
      relationship("rId4", "https://example.org/ppt/media/symbol.png", ' TargetMode="External"'),
      relationship("rId5", "../media/symbol.svg"),
    );
    expect(svgFallbacks(file(outside, blip("rId4", "rId5")))).toEqual(beside());
  });

  it("finds the PNG of a bullet and of a fill", () => {
    const relations = both("../media/symbol.png", "../media/symbol.svg");
    for (const xml of [
      `<a:buBlip>${blip("rId4", "rId5")}</a:buBlip>`,
      `<a:blipFill>${blip("rId4", "rId5")}<a:stretch/></a:blipFill>`,
    ])
      expect(svgFallbacks(file(relations, xml))).toEqual(beside([svg, png(1)]));
  });

  it("leaves a file it cannot read to the converter", () => {
    expect(svgFallbacks(strToU8("keine Office-Datei"))).toEqual(beside());
  });

  it("finds none under a name that every object has", () => {
    const relations = both("../../constructor", "../media/symbol.svg");
    expect(svgFallbacks(file(relations, blip("rId4", "rId5")))).toEqual(beside());
  });

  it.each([
    ["pictures", "<a:blip "],
    ["references to an SVG", "svgBlip "],
    ["references in a picture", "<asvg:svgBlip "],
  ])("reads a part with many unfinished %s in linear time", (_case, tag) => {
    const relations = `${both("../media/symbol.png", "../media/symbol.svg")}${"<Relationship ".repeat(200_000)}`;
    const start = performance.now();
    svgFallbacks(file(relations, `<a:blip r:embed="rId4">${tag.repeat(200_000)}</a:blip>`));
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it.each([
    ["relationships", "ppt/slides", 1_500_000, 0],
    ["relationships of a part with a long name", "a".repeat(60_000), 20_000, 0],
    ["pictures", "ppt/slides", 1, 2_000_000],
  ])("does not hold up a file with too many %s", (_case, folder, relations, pictures) => {
    const packed = pack({
      [`${folder}/_rels/slide1.xml.rels`]: relationships(
        '<Relationship Id="a" Target="a.svg"/>'.repeat(relations),
      ),
      [`${folder}/slide1.xml`]: '<a:blip r:embed="a"><svgBlip r:embed="a"/></a:blip>'.repeat(pictures),
      [`${folder}/a.svg`]: svg,
    });
    const start = performance.now();
    svgFallbacks(packed);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("finds the pictures of many alike SVG in linear time", () => {
    const names = Array.from({ length: 300 }, (_, index) => `image${index}.svg`);
    const alike = (name: string) => strToU8(`<svg>${" ".repeat(20_000)}${name}</svg>`);
    const media = Object.fromEntries(names.map((name) => [name, alike(name)]));
    const fallbacks = beside(...names.map((name): [Uint8Array, Uint8Array] => [alike(name), png(1)]));
    const start = performance.now();
    saved(
      media,
      (standIns) =>
        Object.fromEntries(
          names.flatMap((name, index) => [
            [`word/media/image${index}.svg`, at(standIns, name)],
            [`word/media/media${index}.svg`, at(standIns, name)],
          ]),
        ),
      fallbacks,
    );
    expect(performance.now() - start).toBeLessThan(2000);
  });

  // Zip64: fflate zählt bis zur genannten Zahl weiter, auch hinter dem Ende der Datei.
  it("does not believe a directory that claims more entries than fit into the file", () => {
    const packed = pack({ "word/document.xml": "<w/>", "word/media/a.svg": svg });
    const end = packed.length - 22;
    const file = new Uint8Array(packed.length + 76);
    file.set(packed.subarray(0, end));
    file.set(packed.subarray(end), end + 76);
    const view = new DataView(file.buffer);
    view.setUint32(end, 0x06064b50, true);
    view.setBigUint64(end + 32, 20_000_000n, true);
    view.setBigUint64(end + 48, BigInt(view.getUint32(end + 76 + 16, true)), true);
    view.setUint32(end + 56, 0x07064b50, true);
    view.setBigUint64(end + 64, BigInt(end), true);
    const start = performance.now();
    svgFallbacks(file);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  // In einer Adresse wird „中“ neun Zeichen lang, und der Ordner steht in jedem Ziel.
  it.each(["ü", "中"])("does not hold up a file with many relationships in a folder of %s", (letter) => {
    const packed = pack({
      [`${letter.repeat(960)}/_rels/slide1.xml.rels`]: '<Relationship Id="a" Target="a"/>'.repeat(254_000),
      "a.svg": svg,
    });
    const start = performance.now();
    svgFallbacks(packed);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
