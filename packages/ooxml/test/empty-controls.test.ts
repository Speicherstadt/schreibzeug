import { describe, expect, it } from "vitest";
import { fillControlsBeforeComments } from "../src/empty-controls";

const paragraph = (inner = "") => `<w:p><w:pPr><w:rPr></w:rPr></w:pPr>${inner}</w:p>`;
const control = (inner: string) =>
  `<w:sdt><w:sdtPr><w:id w:val="78"/></w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
const filled = (inner = "") =>
  `<w:sdt><w:sdtPr><w:id w:val="78"/><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${paragraph(`<w:r><w:t xml:space="preserve">${"\u00a0".repeat(4)}</w:t></w:r>${inner}`)}</w:sdtContent></w:sdt>`;
const HIDDEN = '<w:r><w:rPr><w:vanish/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>';
const START = '<w:commentRangeStart w:id="0"/>';
const END = '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>';
const TEXT = "<w:r><w:t>Text</w:t></w:r>";
const IMAGE = "<w:r><w:drawing></w:drawing></w:r>";
const EMPTY = control(paragraph());

describe("fillControlsBeforeComments", () => {
  it.each([
    ["a comment that ends in it", (sdt: string) => paragraph(START + TEXT) + sdt, END],
    ["a comment in an empty paragraph after it", (sdt: string) => sdt + paragraph(START + END), ""],
    [
      "a comment further on, still without text",
      (sdt: string) => sdt + paragraph() + paragraph(START + END),
      "",
    ],
  ])("puts the engine's placeholder into an empty control before %s", (_, around, inside) => {
    expect(fillControlsBeforeComments(around(control(paragraph(inside))))).toBe(around(filled(inside)));
  });

  it("fills only the last of several, which is enough", () => {
    const comment = paragraph(START + END);
    expect(fillControlsBeforeComments(EMPTY + EMPTY + comment + comment)).toBe(
      EMPTY + filled() + comment + comment,
    );
  });

  // Als Platzhalter verschwände das Bild, sobald jemand hineinschreibt.
  it.each([
    ["a picture", IMAGE],
    ["text only after the comment", START + END + TEXT],
  ])("puts a hidden space into a control with %s", (_, inside) => {
    const after = paragraph(START + END);
    expect(fillControlsBeforeComments(control(paragraph(inside)) + after)).toBe(
      control(paragraph(HIDDEN + inside)) + after,
    );
  });

  it("fills the inner one of nested controls", () => {
    const after = paragraph(START + END);
    expect(fillControlsBeforeComments(control(EMPTY) + after)).toBe(control(filled()) + after);
  });

  it.each([
    ["no comment", EMPTY + paragraph(TEXT)],
    ["text between them", EMPTY + paragraph(TEXT) + paragraph(START + END)],
    ["the comment before it", paragraph(START + END) + EMPTY],
    ["text in the control", control(paragraph(TEXT)) + paragraph(START + END)],
    ["a comment that only starts after it", EMPTY + paragraph(START + TEXT + END)],
    ["a control within a line", paragraph(control("")) + paragraph(START + END)],
  ])("changes nothing with %s", (_, xml) => {
    expect(fillControlsBeforeComments(xml)).toBe(xml);
  });
});
