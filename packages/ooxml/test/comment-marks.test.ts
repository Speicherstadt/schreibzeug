import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { prepareComments } from "../src";

const [START, END] = ['<w:commentRangeStart w:id="0"/>', '<w:commentRangeEnd w:id="0"/>'];
const REFERENCE = '<w:r><w:commentReference w:id="0"/></w:r>';
const p = (inside: string, properties = "") => `<w:p>${properties}${inside}</w:p>`;
const text = (value: string) => `<w:r><w:t>${value}</w:t></w:r>`;
const [ONE, TWO] = [text("Eins"), text("Zwei")];

const pack = (part: string, xml: string) => zipSync({ [part]: strToU8(xml) });
const prepared = (inside: string, part = "word/document.xml", root = "body") => {
  const wrap = (xml: string) => `<w:${root}>${xml}</w:${root}>`;
  const xml = strFromU8(unzipSync(prepareComments(pack(part, wrap(inside))))[part] ?? new Uint8Array());
  return xml.slice(root.length + 4, -(root.length + 5));
};

describe("prepareComments", () => {
  it.each([
    [
      "an end into the paragraph before",
      p(START + ONE) + END + p(REFERENCE),
      p(START + ONE + END) + p(REFERENCE),
    ],
    ["a start into the paragraph after", p(ONE) + START + p(TWO + END), p(ONE) + p(START + TWO + END)],
    ["both", START + p(ONE) + END + p(REFERENCE), p(START + ONE + END) + p(REFERENCE)],
    [
      "marks without text between them together",
      p(ONE) + START + END + p(TWO),
      p(ONE) + p(START + END + TWO),
    ],
    ["an end before the first paragraph", END + p(ONE), p(END + ONE)],
    ["a start after the last paragraph", p(ONE) + START, p(ONE + START)],
  ])("moves %s", (_, before, after) => {
    expect(prepared(before)).toBe(after);
  });

  it("leaves the properties of a paragraph first", () => {
    const changed = "<w:pPr><w:pPrChange><w:pPr/></w:pPrChange></w:pPr>";
    for (const properties of ["<w:pPr/>", '\n <w:pPr><w:jc w:val="center"/></w:pPr>', changed])
      expect(prepared(START + p(ONE, properties) + END)).toBe(p(START + ONE + END, properties));
  });

  it("moves them in tables, content controls and text boxes, to where the text is", () => {
    const table = (inside: string) => `<w:tbl><w:tr><w:tc>${inside}</w:tc></w:tr></w:tbl>`;
    expect(prepared(START + table(p(ONE)) + END)).toBe(table(p(START + ONE + END)));
    const control = (inside: string) => `<w:sdt><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
    expect(prepared(control(START + p(ONE) + END))).toBe(control(p(START + ONE + END)));
    const box = (inside: string) => p(`<w:r><w:txbxContent>${inside}</w:txbxContent></w:r>`);
    expect(prepared(box(p(ONE) + START) + p(TWO))).toBe(box(p(ONE + START)) + p(TWO));
  });

  it.each([
    ["word/header1.xml", "hdr"],
    ["word/footnotes.xml", "footnote"],
  ])("moves them in %s", (part, root) => {
    expect(prepared(START + p(ONE) + END, part, root)).toBe(p(START + ONE + END));
  });

  it("puts an end where the text is when only an empty paragraph precedes it", () => {
    expect(prepared(`${p(START + ONE)}<w:p/>${END}`)).toBe(`${p(START + ONE + END)}<w:p/>`);
  });

  it.each([
    ["marks in paragraphs", p(START + ONE + END)],
    [
      "marks in a content control in a paragraph",
      p(`<w:sdt><w:sdtContent>${START}${ONE}${END}</w:sdtContent></w:sdt>`),
    ],
    ["no comments", p(ONE)],
    ["no paragraph for the marks", START + END],
  ])("returns the same bytes with %s", (_, inside) => {
    const docx = pack("word/document.xml", `<w:body>${inside}</w:body>`);
    expect(prepareComments(docx)).toBe(docx);
  });

  it("returns what is not a .docx as it is", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = new Uint8Array([1, 2, 3]);
    expect(prepareComments(broken)).toBe(broken);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("takes a long document in one pass", () => {
    const pages = (START + p(ONE) + END).repeat(50_000);
    const started = performance.now();
    expect(prepared(pages)).toBe(p(START + ONE + END).repeat(50_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
