import { strFromU8, strToU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { isPictureLost, withSvgStandIns } from "../src";
import { growth } from "./growth";
import {
  beside,
  blip,
  jpeg,
  type Parts,
  pack,
  png,
  reference,
  relationship,
  relationships,
  svg,
} from "./svg-parts";

const MEDIA = "http://schemas.microsoft.com/office/2007/relationships/media";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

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

  // Das Tonsymbol kann ein SVG sein („Bild ändern“). x2t schreibt dann als Kennung des Tons die des SVG
  // (core, BinaryFileReaderWriter.cpp, WriteImage: `nMediaRId` nimmt die letzte Datei).
  it("keeps the sound of a picture whose icon is an SVG", () => {
    const parts = saved({ "display8image1.svg": svg }, (standIns) => ({
      "ppt/slides/slide1.xml": `<p:nvPr><a:audioFile r:link="rId5"></a:audioFile><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rId4"></p14:media></p:nvPr>${blip("rId2", "rId4")}`,
      "ppt/slides/_rels/slide1.xml.rels": relationships(
        relationship("rId2", "../media/image1.svg"),
        '<Relationship Id="rId3" Type="http://schemas.microsoft.com/office/2007/relationships/media" Target="../media/media1.mp3"/>',
        relationship("rId4", "../media/media2.svg"),
        '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio" Target="../media/media1.mp3" />',
      ),
      "ppt/media/image1.svg": at(standIns, "display8image1.svg"),
      "ppt/media/media1.mp3": strToU8("Ton"),
      "ppt/media/media2.svg": at(standIns, "display8image1.svg"),
    }));
    expect(parts["ppt/slides/slide1.xml"]).toMatch(/<p14:media [^>]*r:embed="rId3"/);
    expect(parts["ppt/slides/slide1.xml"]).toContain(blip("rId2", "rId4"));
  });

  // Kennungen und Reihenfolge wie von x2t geschrieben: ein Film mit SVG davor, danach ein Ton mit SVG.
  it("keeps each sound and film apart when several icons are SVGs", () => {
    const standIns = withSvgStandIns({ "display8image1.svg": svg }, new Map());
    const at = standIns?.media["display8image1.svg"] ?? new Uint8Array();
    const shown = (kind: string, link: string, wrong: string) =>
      `<p:nvPr><a:${kind}File r:link="${link}"></a:${kind}File><p14:media r:embed="${wrong}"></p14:media></p:nvPr>`;
    const file = pack({
      "ppt/slides/slide1.xml": `${shown("video", "rId5", "rId4")}${blip("rId2", "rId4")}${shown("audio", "rId9", "rId8")}${blip("rId6", "rId8")}`,
      "ppt/slides/_rels/slide1.xml.rels": relationships(
        relationship("rId2", "../media/image1.svg"),
        `<Relationship Id="rId3" Type="${MEDIA}" Target="../media/media1.mp4"/>`,
        relationship("rId4", "../media/media2.svg"),
        `<Relationship Id="rId5" Type="${OFFICE}/video" Target="../media/media1.mp4"/>`,
        relationship("rId6", "../media/image1.svg"),
        `<Relationship Id="rId7" Type="${MEDIA}" Target="../media/media3.mp3"/>`,
        relationship("rId8", "../media/media2.svg"),
        `<Relationship Id="rId9" Type="${OFFICE}/audio" Target="../media/media3.mp3"/>`,
      ),
      "ppt/media/image1.svg": at,
      "ppt/media/media2.svg": at,
      "ppt/media/media1.mp4": strToU8("Film"),
      "ppt/media/media3.mp3": strToU8("Ton"),
    });
    const slide = strFromU8(
      unzipSync(standIns?.restore(file) ?? file)["ppt/slides/slide1.xml"] ?? new Uint8Array(),
    );
    expect([...slide.matchAll(/<p14:media r:embed="([^"]*)"/g)].map(([, id]) => id)).toEqual([
      "rId3",
      "rId7",
    ]);
  });

  it("tells a lost picture from another failure", () => {
    const standIns = withSvgStandIns({ "image1.svg": svg }, new Map());
    const at = standIns?.media["image1.svg"] ?? new Uint8Array();
    const failure = (path: string) => {
      try {
        standIns?.restore(pack({ [path]: at }));
      } catch (error) {
        return isPictureLost(error);
      }
    };
    expect(failure("word/media/image1.svg")).toBe(true);
    expect(failure("word/media/anders.svg")).toBe(false);
  });

  it("has nothing to do without an SVG", () => {
    expect(withSvgStandIns({ "image2.png": png(1) }, beside())).toBeNull();
  });

  // An einem leeren Bild bricht der Konverter ab, und nichts wird gespeichert.
  it("does not hide an empty SVG", () => {
    expect(withSvgStandIns({ "image1.svg": new Uint8Array() }, beside())).toBeNull();
  });

  // x2t öffnet eine Datei mit EMF nicht zuverlässig (#528); lieber nicht speichern als eine, die nicht mehr aufgeht.
  it.each(["emf", "wmf"])("has none for the SVG of an %s", (extension) => {
    const media = { "display2image1.svg": svg, [`display2image1.${extension}`]: png(1) };
    expect(withSvgStandIns(media, beside())).toBeNull();
  });

  // Ein Vergleich aller SVG miteinander wüchse quadratisch.
  it("finds the pictures of many alike SVG in linear time", { timeout: 120_000 }, () => {
    const make = (n: number) => {
      const names = Array.from({ length: n }, (_, index) => `image${index}.svg`);
      const alike = (name: string) => strToU8(`<svg>${" ".repeat(20_000)}${name}</svg>`);
      const standIns = withSvgStandIns(
        Object.fromEntries(names.map((name) => [name, alike(name)])),
        beside(...names.map((name): [Uint8Array, Uint8Array] => [alike(name), png(1)])),
      );
      if (!standIns) throw new Error("No SVG.");
      const file = pack(
        Object.fromEntries(
          names.flatMap((name, index) => [
            [`word/media/image${index}.svg`, at(standIns.media, name)],
            [`word/media/media${index}.svg`, at(standIns.media, name)],
          ]),
        ),
      );
      return () => standIns.restore(file);
    };
    expect(growth((restore) => restore(), make, 100)).toBeLessThan(30);
  });
});
