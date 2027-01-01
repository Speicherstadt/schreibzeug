import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { MAX_UNZIPPED_BYTES, repairComments } from "../src";

const TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relationships = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
const IMAGE = `<Relationship Id="rId1" Type="${TYPE}/image" Target="media/image1.png"/>`;
const COMMENTS = `<Relationship Id="rId7" Type="${TYPE}/comments" Target="comments.xml"/>`;
const MARK = '<w:r><w:commentReference w:id="0"/></w:r>';

const pack = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));
/** Wie ein Teil in der Datei liegt: 0 ungepackt, 8 gepackt (APPNOTE.TXT, 4.4.5). */
const STORED = 0;
const methodOf = (docx: Uint8Array, part: string) => {
  const methods = new Map<string, number>();
  unzipSync(docx, { filter: ({ name, compression }) => !methods.set(name, compression) });
  return methods.get(part);
};
const read = (docx: Uint8Array, name: string) => strFromU8(unzipSync(docx)[name] ?? new Uint8Array());

describe("repairComments", () => {
  it.each(["header1", "footer2", "footnotes", "endnotes"])(
    "relates %s to the comments and keeps its other relationships",
    (part) => {
      const docx = repairComments(
        pack({
          [`word/${part}.xml`]: MARK,
          [`word/_rels/${part}.xml.rels`]: relationships(IMAGE),
          "word/comments.xml": "<w:comments/>",
        }),
      );
      const rels = read(docx, `word/_rels/${part}.xml.rels`);
      expect(rels).toContain(IMAGE);
      expect(rels).toMatch(/Type="[^"]+\/relationships\/comments" Target="comments\.xml"/);
      expect(read(docx, `word/${part}.xml`)).toBe(MARK);
      expect(read(docx, "word/comments.xml")).toBe("<w:comments/>");
    },
  );

  it.each<[string, Record<string, string>]>([
    ["no", {}],
    ["an empty", { "word/_rels/header1.xml.rels": relationships("").replace("></Relationships>", "/>") }],
  ])("writes the relationships of a part that has %s list of them", (_, rels) => {
    const docx = repairComments(
      pack({ "word/header1.xml": MARK, "word/comments.xml": "<w:comments/>", ...rels }),
    );
    expect(read(docx, "word/_rels/header1.xml.rels")).toMatch(
      /^<\?xml [^>]*><Relationships [^<>]*><Relationship [^<>]* Target="comments\.xml"\/><\/Relationships>$/,
    );
  });

  it("relates every part with a comment, not only the first", () => {
    const parts = ["header1", "header2", "header3", "footer1", "footnotes", "endnotes"];
    const docx = repairComments(
      pack({
        ...Object.fromEntries(parts.map((part) => [`word/${part}.xml`, MARK])),
        "word/comments.xml": "<w:comments/>",
      }),
    );
    const related = parts.filter((part) =>
      read(docx, `word/_rels/${part}.xml.rels`).includes('Target="comments.xml"'),
    );
    expect(related).toEqual(parts);
  });

  it.each<[string, Record<string, string>]>([
    [
      "no comment outside the text",
      { "word/document.xml": MARK, "word/header1.xml": "<w:p/>", "word/comments.xml": "<w:comments/>" },
    ],
    [
      "a part that is related already",
      {
        "word/header1.xml": MARK,
        "word/_rels/header1.xml.rels": relationships(COMMENTS),
        "word/comments.xml": "<w:comments/>",
      },
    ],
    ["marks without any comments", { "word/header1.xml": MARK }],
  ])("returns the same bytes with %s", (_, parts) => {
    const docx = pack(parts);
    expect(repairComments(docx)).toBe(docx);
  });

  // Schon gepackte Bilder noch einmal zu packen, hielte das Speichern sekundenlang auf.
  it("stores images that did not pack as they are", () => {
    const photo = crypto.getRandomValues(new Uint8Array(10_000));
    const docx = repairComments(
      zipSync({
        "word/header1.xml": strToU8(MARK),
        "word/comments.xml": strToU8("<w:comments/>"),
        "word/media/image1.jpg": photo,
      }),
    );
    expect(read(docx, "word/_rels/header1.xml.rels")).toContain('Target="comments.xml"');
    expect(unzipSync(docx)["word/media/image1.jpg"]).toEqual(photo);
    expect(methodOf(docx, "word/media/image1.jpg")).toBe(STORED);
  });

  // x2t gibt den Inhalt von Bildern unverändert weiter: 60 MB Nullen hinter einem kleinen Bild sind gepackt 60 KB.
  it("keeps a file small whose image packs well", () => {
    const docx = pack({
      "word/header1.xml": MARK,
      "word/comments.xml": "<w:comments/>",
      "word/media/image1.png": "\0".repeat(1_000_000),
    });
    const related = repairComments(docx);
    expect(read(related, "word/_rels/header1.xml.rels")).toContain('Target="comments.xml"');
    expect(related.length).toBeLessThan(docx.length * 2);
    // Nicht mit `toEqual`: Eine Million Bytes einzeln zu vergleichen dauert Sekunden.
    const image = unzipSync(related)["word/media/image1.png"] ?? new Uint8Array();
    expect(Buffer.compare(image, new Uint8Array(1_000_000))).toBe(0);
  });

  it("does not take a link to the address of the relationship type for the relationship", () => {
    const link = `<Relationship Id="rId1" Type="${TYPE}/hyperlink" Target="${TYPE}/comments" TargetMode="External"/>`;
    const docx = repairComments(
      pack({
        "word/header1.xml": MARK,
        "word/comments.xml": "<w:comments/>",
        "word/_rels/header1.xml.rels": relationships(link),
      }),
    );
    const rels = read(docx, "word/_rels/header1.xml.rels");
    expect(rels).toContain(link);
    expect(rels).toContain('Target="comments.xml"');
  });

  // Die Grenze gilt für fremde Dateien; hier bliebe die Datei sonst still ohne Beziehung. Das Bild liegt ungepackt
  // in der Datei, weil Packen und Entpacken von 128 MB in der CI über 5 s dauerten.
  it("relates a file larger than what may be read from an unknown file", () => {
    const docx = repairComments(
      zipSync({
        "word/header1.xml": strToU8(MARK),
        "word/comments.xml": strToU8("<w:comments/>"),
        "word/media/image1.png": [new Uint8Array(MAX_UNZIPPED_BYTES + 1), { level: 0 }],
      }),
    );
    expect(read(docx, "word/_rels/header1.xml.rels")).toContain('Target="comments.xml"');
    expect(docx.length).toBeGreaterThan(MAX_UNZIPPED_BYTES);
  });

  it("fills an empty content control before a comment", () => {
    const control = "<w:sdt><w:sdtPr></w:sdtPr><w:sdtContent><w:p ></w:p></w:sdtContent></w:sdt>";
    const docx = repairComments(
      pack({ "word/document.xml": `${control}<w:p >${MARK}</w:p>`, "word/comments.xml": "<w:comments/>" }),
    );
    expect(read(docx, "word/document.xml")).toContain("<w:showingPlcHdr/>");
    expect(read(docx, "word/_rels/document.xml.rels")).toBe("");
  });

  it("returns what is not a .docx as it is", () => {
    const broken = new Uint8Array([1, 2, 3]);
    expect(repairComments(broken)).toBe(broken);
  });
});
