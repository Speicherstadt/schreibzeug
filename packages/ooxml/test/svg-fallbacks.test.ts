import { strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { svgFallbacks } from "../src";
import { beside, blip, pack, png, reference, relationship, relationships, svg } from "./svg-parts";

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

  it.each(["Bild für Grüße.svg", "Bild.SVG"])("finds the picture beside %s", (name) => {
    const made = pack({
      "word/document.xml": blip("rId4", "rId5"),
      "word/_rels/document.xml.rels": relationships(
        relationship("rId4", "media/Bild für Grüße.png"),
        relationship("rId5", `media/${name}`),
      ),
      "word/media/Bild für Grüße.png": png(1),
      [`word/media/${name}`]: svg,
    });
    expect(svgFallbacks(made)).toEqual(beside([svg, png(1)]));
  });

  // „中“ wird in der Adresse neun Zeichen lang: 180 Zeichen passen, 360 nicht.
  it.each([
    [20, 1],
    [40, 0],
  ])("measures a folder of %i letters the way it stands in the address", (length, found) => {
    const folder = "中".repeat(length);
    const file = pack({
      [`${folder}/a.xml`]: blip("rId1", "rId2"),
      [`${folder}/_rels/a.xml.rels`]: relationships(
        relationship("rId1", "/a.png"),
        relationship("rId2", "/a.svg"),
      ),
      "a.png": new Uint8Array([1]),
      "a.svg": svg,
    });
    expect(svgFallbacks(file).size).toBe(found);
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
