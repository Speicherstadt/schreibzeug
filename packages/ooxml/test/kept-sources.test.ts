import { strFromU8, type Unzipped, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { newKeeper } from "../src";
import { keepSources, restoreSources, withoutMarks } from "../src/kept-sources";
import { growth } from "./growth";
import { pack, relationship, relationships } from "./svg-parts";

/* Die Adressen verknüpfter Tabellen, Filme und Töne (#584). */

const outside = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}" TargetMode="External"/>`;
const WORD = ["word/document.xml", "word/_rels/document.xml.rels"] as const;
const SLIDE = ["ppt/slides/slide1.xml", "ppt/slides/_rels/slide1.xml.rels"] as const;
const file = ([part, relations]: readonly [string, string], xml: string, ...inner: string[]) =>
  pack({ [part]: xml, [relations]: relationships(...inner) });
const read = (bytes: Uint8Array, name: string) => strFromU8(unzipSync(bytes)[name] ?? new Uint8Array());

const FILM = "https://filme.example/ordner/film.mp4?a=1&amp;b=2";
const SHEET = "file:///C:/Eigene%20Dateien/umsatz.xlsx";
const ole = (program: string, id = "rId1", mode = "Always") =>
  `<o:OLEObject ProgID="${program}" ShapeID="_x0000_i1025" ObjectID="_1" r:id="${id}" Type="Link" UpdateMode="${mode}"/>`;
const oleOnSlide = (program: string, how: string) =>
  `<p:oleObj name="x" r:id="rId1" progId="${program}">${how}<p:pic/></p:oleObj>`;

describe("a linked film", () => {
  it("comes back with its whole address, from what the converter leaves of it", () => {
    const { file: kept, sources } = keepSources(
      file(SLIDE, "<p:sld/>", outside("rId1", "video", FILM), outside("rId2", "audio", "C:/x/film.mp4")),
    );
    const cut = read(kept, SLIDE[1]).replace(/Target="[^"]*\//g, 'Target="');
    expect(cut).toMatch(/Target="film\.mp4\?a=1&amp;b=2#schreibzeug-1-[0-9a-f]{8}"/);
    expect(read(restoreSources(pack({ [SLIDE[1]]: cut }), sources), SLIDE[1])).toBe(
      relationships(outside("rId1", "video", FILM), outside("rId2", "audio", "C:/x/film.mp4")),
    );
  });

  it("points outside everywhere, also where the converter names a file inside", () => {
    const { sources } = keepSources(file(SLIDE, "", outside("rId1", "video", FILM)));
    const [key] = sources.keys();
    const inside = outside("rId2", "media", `../media/film.mp4#schreibzeug-${key}`).replace(
      ' TargetMode="External"',
      "",
    );
    const restored = restoreSources(file(SLIDE, "", inside), sources);
    expect(read(restored, SLIDE[1])).toBe(relationships(outside("rId2", "media", FILM)));
  });

  it("from another document loses the mark, and gets no address of this one", () => {
    const { sources } = keepSources(file(SLIDE, "", outside("rId1", "video", FILM)));
    const saved = file(SLIDE, "", outside("rId1", "video", "film.mp4#schreibzeug-1-00000000"));
    expect(read(restoreSources(saved, sources), SLIDE[1])).toBe(
      relationships(outside("rId1", "video", "film.mp4")),
    );
  });
});

describe("a linked sheet", () => {
  it("in Word points to its file again", () => {
    const { file: kept, sources } = keepSources(
      file(
        WORD,
        ole("Excel.Sheet.12") + ole("Word.Document.12", "rId9"),
        outside("rId1", "oleObject", SHEET),
      ),
    );
    const saved = pack({
      [WORD[0]]: read(kept, WORD[0]),
      [WORD[1]]: relationships(
        outside("rId1", "oleObject", "embeddings/maskFile.xlsx").replace(/ TargetMode="External"/, ""),
      ),
    });
    const restored = restoreSources(saved, sources);
    expect(read(restored, WORD[1])).toBe(relationships(outside("rId1", "oleObject", SHEET)));
    expect(read(restored, WORD[0])).toBe(ole("Excel.Sheet.12") + ole("Word.Document.12", "rId9"));
  });

  it.each(['<p:link updateAutomatic="1"/>', "<p:link/>"])("on a slide is linked again: %s", (link) => {
    const { file: kept, sources } = keepSources(
      file(SLIDE, oleOnSlide("Excel.Sheet.12", link), outside("rId1", "oleObject", SHEET)),
    );
    // x2t schreibt jedes Objekt als eingebettet.
    const saved = file(
      SLIDE,
      read(kept, SLIDE[0]).replace(link, "<p:embed/>"),
      relationship("rId1", "x").replace("/image", "/oleObject"),
    );
    const restored = restoreSources(saved, sources);
    expect(read(restored, SLIDE[0])).toBe(oleOnSlide("Excel.Sheet.12", link));
    expect(read(restored, SLIDE[1])).toBe(relationships(outside("rId1", "oleObject", SHEET)));
  });
});

describe("something pasted from another document", () => {
  const film = "film.mp4#schreibzeug-1-0a1b2c3d";
  const saved = pack({
    "ppt/slides/slide1.xml":
      '<p:oleObj r:id="rId2" progId="Excel.Sheet.12#schreibzeug-2-0a1b2c3da"><p:embed/>',
    "ppt/slides/_rels/slide1.xml.rels": relationships(
      relationship("rId1", film).replace("/image", "/video"),
      relationship("rId2", "../embeddings/a.xlsx").replace("/image", "/oleObject"),
    ),
  });
  const textOf = (parts: Unzipped) =>
    Object.values(parts)
      .map((bytes) => strFromU8(bytes))
      .join("\n");

  it("leaves no mark in a document that had none of its own", () => {
    const text = textOf(unzipSync(newKeeper(async () => ({})).restore(saved, {})));
    expect(text).toContain('Target="film.mp4"');
    expect(text).toContain('progId="Excel.Sheet.12"');
    expect(text).not.toContain("schreibzeug");
  });

  it("leaves no mark in a workbook", () => {
    const sheet = (mark: string) =>
      `<oleObjects><oleObject progId="Excel.Sheet.12${mark}" shapeId="1" r:id="rId2"><objectPr/></oleObject></oleObjects>`;
    const workbook = (mark: string) =>
      pack({
        "xl/worksheets/sheet1.xml": sheet(mark),
        "xl/worksheets/_rels/sheet1.xml.rels": relationships(outside("rId2", "oleObject", "")),
      });
    const restored = newKeeper(async () => ({})).restore(workbook("#schreibzeug-1-57142600a"), {});
    expect(unzipSync(restored)).toEqual(unzipSync(workbook("")));
  });

  it("names no film inside the presentation that is not there", () => {
    const inside = relationship("rId3", `../media/${film}`).replace("/image", "/media");
    const restored = newKeeper(async () => ({})).restore(file(SLIDE, "", inside), {});
    expect(read(restored, SLIDE[1])).toBe(relationships(outside("rId3", "media", "film.mp4")));
  });
});

it("leaves no mark of a pasted film in an .odp, and any other as it is", () => {
  const odp = (href: string) => pack({ "content.xml": `<draw:plugin xlink:href="${href}"/>` });
  expect(unzipSync(withoutMarks(odp("film.mp4#schreibzeug-1-0a1b2c3d")))).toEqual(unzipSync(odp("film.mp4")));
  const plain = odp("film.mp4#t=5");
  expect(withoutMarks(plain)).toBe(plain);
});

it("leaves a file without such an address alone", () => {
  const plain = file(
    WORD,
    ole("Excel.Sheet.12"),
    relationship("rId1", "embeddings/a.xlsx"),
    outside("rId2", "hyperlink", FILM),
  );
  expect(keepSources(plain).file).toBe(plain);
});

it("keeps apart what only looks alike, for everyone who opens the file in the same way", () => {
  const links = ["https://a.example/film.mp4", "https://b.example/film.mp4", "https://a.example/film.mp4"];
  const made = () =>
    keepSources(file(SLIDE, "", ...links.map((link, index) => outside(`rId${index}`, "video", link))));
  expect([...made().sources.values()]).toEqual(links.slice(0, 2));
  expect(made().sources).toEqual(made().sources);
});

describe("a prepared file", () => {
  const trip = (bytes: Uint8Array) => {
    const { file: kept, sources } = keepSources(bytes);
    return restoreSources(kept, sources);
  };
  const cases = {
    "many addresses": (n: number) =>
      file(
        WORD,
        Array.from({ length: n / 8 }, (_, index) => ole("Excel.Sheet.12", `rId${index}`)).join(""),
        ...Array.from({ length: n / 8 }, (_, index) =>
          outside(`rId${index}`, "oleObject", `https://a.example/${index}`),
        ),
      ),
    "an address full of marks": (n: number) =>
      file(SLIDE, "", outside("rId1", "video", "#schreibzeug-1".repeat(n))),
    "a program full of spaces": (n: number) =>
      file(
        WORD,
        `<o:OLEObject r:id="rId1" ProgID${" ".repeat(n * 8)}/>`.repeat(3),
        outside("rId1", "oleObject", "x"),
      ),
    "many beginnings of an object": (n: number) =>
      file(WORD, "<o:OLEObject ".repeat(n), outside("rId1", "oleObject", "x")),
    "spaces behind an object": (n: number) =>
      file(WORD, `${ole("a")}${" ".repeat(n * 8)}x`, outside("rId1", "oleObject", "x")),
  };
  it.each(Object.entries(cases))(
    "with %s takes linear time",
    (_name, make) => {
      expect(growth(trip, make, 4000)).toBeLessThan(24);
    },
    60_000,
  );
});
