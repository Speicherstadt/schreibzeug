import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { relateComments } from "../src";

const TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relationships = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
const IMAGE = `<Relationship Id="rId1" Type="${TYPE}/image" Target="media/image1.png"/>`;
const COMMENTS = `<Relationship Id="rId7" Type="${TYPE}/comments" Target="comments.xml"/>`;
const MARK = '<w:r><w:commentReference w:id="0"/></w:r>';

const pack = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));
const read = (docx: Uint8Array, name: string) => strFromU8(unzipSync(docx)[name] ?? new Uint8Array());

describe("relateComments", () => {
  it.each(["header1", "footer2", "footnotes", "endnotes"])(
    "relates %s to the comments and keeps its other relationships",
    (part) => {
      const docx = relateComments(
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

  it("writes the relationships of a part that has none yet", () => {
    const docx = relateComments(pack({ "word/header1.xml": MARK, "word/comments.xml": "<w:comments/>" }));
    expect(read(docx, "word/_rels/header1.xml.rels")).toMatch(
      /^<\?xml .*Target="comments\.xml".*<\/Relationships>$/,
    );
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
    expect(relateComments(docx)).toBe(docx);
  });

  it("returns what is not a .docx as it is", () => {
    const broken = new Uint8Array([1, 2, 3]);
    expect(relateComments(broken)).toBe(broken);
  });
});
