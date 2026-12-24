import { describe, expect, it } from "vitest";
import { fillControlsBeforeComments } from "../src/empty-controls";

const paragraph = (inner = "") => `<w:p><w:pPr><w:rPr></w:rPr></w:pPr>${inner}</w:p>`;
const control = (inner: string) =>
  `<w:sdt><w:sdtPr><w:id w:val="78"/></w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
const typed = (type: string, inner = paragraph()) =>
  `<w:sdt><w:sdtPr><w:id w:val="79"/>${type}</w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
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

  // Gemessen: Damit öffnet LibreOffice die Datei auch leer. Ihr Wert bleibt, wie er ist.
  it.each([
    "<w:date></w:date>",
    "<w:dropDownList></w:dropDownList>",
    "<w:comboBox></w:comboBox>",
    "<w:picture/>",
    "<w:docPartObj></w:docPartObj>",
  ])("leaves a control with %s alone, and one before or in it", (type) => {
    const after = paragraph(START + END);
    for (const xml of [typed(type) + after, EMPTY + typed(type) + after, typed(type, EMPTY) + after])
      expect(fillControlsBeforeComments(xml)).toBe(xml);
    expect(fillControlsBeforeComments(typed(type) + EMPTY + after)).toBe(typed(type) + filled() + after);
  });

  it.each(['<w:lock w:val="sdtContentLocked"/>', '<w:dataBinding w:xpath="/a"/>'])(
    "marks a control with %s as empty instead of giving it a value",
    (property) => {
      const xml = fillControlsBeforeComments(typed(property) + paragraph(START + END));
      expect(xml).toContain(`${property}<w:showingPlcHdr/></w:sdtPr>`);
      expect(fillControlsBeforeComments(xml)).toBe(xml);
    },
  );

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
