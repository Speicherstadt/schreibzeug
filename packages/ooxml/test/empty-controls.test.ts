import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairComments } from "../src";
import { fillControlsBeforeComments } from "../src/empty-controls";

const paragraph = (inner = "") => `<w:p><w:pPr><w:rPr></w:rPr></w:pPr>${inner}</w:p>`;
const control = (inner: string, properties = "") =>
  `<w:sdt><w:sdtPr><w:id w:val="78"/>${properties}</w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
const START = '<w:commentRangeStart w:id="0"/>';
const END = '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>';
const COMMENT = paragraph(START + END);
const TEXT = "<w:r><w:t>Text</w:t></w:r>";
const IMAGE = "<w:r><w:drawing></w:drawing></w:r>";
const NOTE = '<w:r><w:footnoteReference w:id="1"/></w:r>';
const EMPTY = control(paragraph("<w:r></w:r>"));

const SPACES = `<w:r><w:t xml:space="preserve">${"\u00a0".repeat(4)}</w:t></w:r>`;
const PLACEHOLDER = control(paragraph(`${SPACES}<w:r></w:r>`), "<w:showingPlcHdr/>");
/** Ein Zeichen ohne Breite. */
const MARKER = "<w:r><w:t>\u200b</w:t></w:r>";

const textBox = (inner: string) =>
  `<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>${inner}</w:txbxContent></mc:Choice>` +
  `<mc:Fallback><w:txbxContent>${inner}</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>`;

describe("fillControlsBeforeComments", () => {
  it.each([
    ["directly after it", COMMENT],
    ["further on, still without text", paragraph() + COMMENT],
  ])("puts the engine's placeholder into an empty control before a comment %s", (_, after) => {
    expect(fillControlsBeforeComments(EMPTY + after)).toBe(PLACEHOLDER + after);
  });

  // Als Platzhalter löschte die Engine das alles, sobald jemand hineinschreibt.
  it.each([
    ["the end of a comment", END],
    ["a picture", IMAGE],
    ["a formula", "<m:oMath><m:r><m:t>a</m:t></m:r></m:oMath>"],
    ["a page break", '<w:r><w:br w:type="page"/></w:r>'],
    ["text only after the comment", START + END + TEXT],
  ])("puts a character without width into a control with %s", (_, inside) => {
    expect(fillControlsBeforeComments(control(paragraph(inside)) + COMMENT)).toBe(
      control(paragraph(MARKER + inside)) + COMMENT,
    );
  });

  // Schreibt jemand hinein, ersetzt die Engine einen Platzhalter samt allen Absätzen. Selbst setzt sie ihn
  // nur in einen einzigen leeren Absatz ohne Abschnittswechsel (e2e/comment-control.spec.ts).
  it.each([
    ["three empty paragraphs", paragraph() + paragraph() + paragraph()],
    ["a section break", "<w:p><w:pPr><w:sectPr></w:sectPr></w:pPr></w:p>"],
  ])("does not mark a control with %s as a placeholder", (_, inside) => {
    const filled = fillControlsBeforeComments(control(inside) + COMMENT);
    expect(filled).toContain(MARKER);
    expect(filled.replace(MARKER, "")).toBe(control(inside) + COMMENT);
  });

  // So schreibt Schreibzeug ein leeres Steuerelement in fetter Schrift. Mit einem Platzhalter ginge sie beim
  // Hineinschreiben verloren (e2e/comment-control.spec.ts).
  it("keeps the formatting of an empty control", () => {
    const bold = "<w:r><w:rPr><w:b/></w:rPr></w:r>";
    const marker = "<w:r><w:rPr><w:b/></w:rPr><w:t>\u200b</w:t></w:r>";
    for (const inside of [bold + bold, bold + END])
      expect(fillControlsBeforeComments(control(paragraph(inside)) + COMMENT)).toBe(
        control(paragraph(marker + inside)) + COMMENT,
      );
  });

  // So schreibt der Konverter ein Schriftformat, das selbst eine verfolgte Änderung ist.
  it("keeps formatting that is a tracked change", () => {
    const change = '<w:rPrChange w:id="0" w:author="A"><w:rPr></w:rPr></w:rPrChange>';
    const run = (text = "") => `<w:r><w:rPr><w:b/>${change}</w:rPr>${text}</w:r>`;
    expect(fillControlsBeforeComments(control(paragraph(run())) + COMMENT)).toBe(
      control(paragraph(run("<w:t>\u200b</w:t>") + run())) + COMMENT,
    );
  });

  it("does not take the formatting of a run further on", () => {
    const after = COMMENT + paragraph("<w:r><w:rPr><w:vanish/></w:rPr></w:r>");
    expect(fillControlsBeforeComments(control(paragraph() + paragraph()) + after)).toBe(
      control(paragraph(MARKER) + paragraph()) + after,
    );
  });

  it("reads formats and properties of a usual length", () => {
    const format = `<w:rPr><w:rFonts w:ascii="${"a".repeat(2_000)}"/></w:rPr>`;
    expect(fillControlsBeforeComments(control(paragraph(`<w:r>${format}</w:r>`)) + COMMENT)).toContain(
      `<w:r>${format}<w:t>\u200b</w:t></w:r>`,
    );
    const tabs = `<w:pPr><w:tabs>${'<w:tab w:val="left" w:pos="720"/>'.repeat(20)}</w:tabs></w:pPr>`;
    expect(fillControlsBeforeComments(control(`<w:p>${tabs}</w:p>`) + COMMENT)).toBe(
      control(`<w:p>${tabs}${SPACES}</w:p>`, "<w:showingPlcHdr/>") + COMMENT,
    );
  });

  // Text daneben wäre sonst auch versteckt.
  it("does not take the formatting of a run with something in it", () => {
    const hidden = "<w:r><w:rPr><w:vanish/></w:rPr><w:drawing></w:drawing></w:r>";
    expect(fillControlsBeforeComments(control(paragraph(hidden)) + COMMENT)).toBe(
      control(paragraph(MARKER + hidden)) + COMMENT,
    );
  });

  it("fills nested controls that both stand before a comment", () => {
    const inner = control(paragraph());
    const filled = control(paragraph(SPACES), "<w:showingPlcHdr/>");
    expect(fillControlsBeforeComments(control(END + inner) + COMMENT)).toBe(
      control(END + filled.replace(SPACES, MARKER + SPACES)) + COMMENT,
    );
  });

  it("fills a control as deep as the converter writes them", () => {
    const deep = (inside: string) =>
      Array.from({ length: 126 }).reduce<string>((inner) => control(inner), inside);
    expect(fillControlsBeforeComments(deep(EMPTY) + COMMENT)).toBe(deep(PLACEHOLDER) + COMMENT);
  });

  it.each([
    ["the second control in a building block", control(EMPTY + EMPTY, "<w:docPartObj/>")],
    ["a control without a paragraph", control("")],
  ])("leaves %s alone", (_, xml) => {
    expect(fillControlsBeforeComments(xml + COMMENT)).toBe(xml + COMMENT);
  });

  // Der Kommentar steht im leeren Absatz, in einer Formel, an einem Bild oder in einer Tabellenzelle dahinter.
  it.each([
    ["a formula", paragraph(`${START}<m:oMath><m:r><m:t>a</m:t></m:r></m:oMath>${END}`)],
    ["a picture", paragraph(START + IMAGE + END)],
    ["an empty table cell", `<w:tbl><w:tr><w:tc>${COMMENT}</w:tc></w:tr></w:tbl>`],
  ])("fills a control that holds only a table with an empty cell before a comment on %s", (_, after) => {
    const table = (inner: string) => `<w:tbl><w:tr><w:tc>${paragraph(inner)}</w:tc></w:tr></w:tbl>`;
    expect(fillControlsBeforeComments(control(table("")) + after)).toBe(control(table(MARKER)) + after);
  });

  it("fills only the last of several, which is enough", () => {
    expect(fillControlsBeforeComments(EMPTY + EMPTY + COMMENT + COMMENT)).toBe(
      EMPTY + PLACEHOLDER + COMMENT + COMMENT,
    );
  });

  it("fills the inner one of nested controls", () => {
    expect(fillControlsBeforeComments(control(EMPTY) + COMMENT)).toBe(control(PLACEHOLDER) + COMMENT);
  });

  it("fills a control in a text box, in both of its versions", () => {
    expect(fillControlsBeforeComments(textBox(EMPTY + COMMENT))).toBe(textBox(PLACEHOLDER + COMMENT));
    // Der Absatz um das Textfeld geht danach weiter.
    const inline = textBox(paragraph(TEXT)).replace(/<\/w:p>$/, `${control("")}</w:p>`);
    expect(fillControlsBeforeComments(inline + COMMENT)).toBe(inline + COMMENT);
  });

  it("says that a control is empty only once, and nowhere without properties", () => {
    const flag = '<w:showingPlcHdr w:val="true" />';
    expect(fillControlsBeforeComments(control(paragraph(), flag) + COMMENT)).toBe(
      control(paragraph(SPACES), flag) + COMMENT,
    );
    const bare = (inner: string) => `<w:sdt><w:sdtContent>${paragraph(inner)}</w:sdtContent></w:sdt>`;
    expect(fillControlsBeforeComments(control(paragraph(TEXT)) + bare("") + COMMENT)).toBe(
      control(paragraph(TEXT)) + bare(MARKER) + COMMENT,
    );
  });

  it("says that a control is empty even if one before it already does", () => {
    const marked = control(paragraph(SPACES), "<w:showingPlcHdr/>");
    expect(fillControlsBeforeComments(marked + EMPTY + COMMENT)).toBe(marked + PLACEHOLDER + COMMENT);
  });

  it.each(["header1", "footnotes"])("fills a control in %s and relates that part to the comments", (part) => {
    const docx = repairComments(
      zipSync({
        [`word/${part}.xml`]: strToU8(EMPTY + COMMENT),
        "word/comments.xml": strToU8("<w:comments/>"),
      }),
    );
    const read = (name: string) => strFromU8(unzipSync(docx)[name] ?? new Uint8Array());
    expect(read(`word/${part}.xml`)).toBe(PLACEHOLDER + COMMENT);
    expect(read(`word/_rels/${part}.xml.rels`)).toContain('Target="comments.xml"');
  });

  // Gemessen: Damit öffnet LibreOffice die Datei auch leer. Ihr Wert bleibt, wie er ist.
  it.each([
    "date",
    "dropDownList",
    "comboBox",
    "picture",
    "docPartObj",
    "docPartList",
    "citation",
    "w14:checkbox",
  ])("leaves a control of the kind %s alone, and one before or in it", (kind) => {
    const type = kind.includes(":") ? `<${kind}/>` : `<w:${kind}/>`;
    const typed = control(paragraph(), type);
    for (const xml of [typed + COMMENT, EMPTY + typed + COMMENT, control(EMPTY, type) + COMMENT])
      expect(fillControlsBeforeComments(xml)).toBe(xml);
    expect(fillControlsBeforeComments(typed + EMPTY + COMMENT)).toBe(typed + PLACEHOLDER + COMMENT);
  });

  // Gemessen: LibreOffice liest das alles wie Text.
  it.each([
    ["text", TEXT],
    ["a tab", "<w:r><w:tab/></w:r>"],
    ["deleted text", "<w:del><w:r><w:delText>weg</w:delText></w:r></w:del>"],
    ["a hyphen that keeps the line", "<w:r><w:noBreakHyphen/></w:r>"],
    ["a footnote", NOTE],
    ["an endnote", '<w:r><w:endnoteReference w:id="1"/></w:r>'],
    ["a field", '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'],
    ["a control within the line", control("")],
  ])("changes nothing with %s in or after the control", (_, inner) => {
    for (const xml of [control(paragraph(inner)) + COMMENT, EMPTY + paragraph(inner) + COMMENT])
      expect(fillControlsBeforeComments(xml)).toBe(xml);
  });

  it.each([
    ["no comment", EMPTY + paragraph(TEXT)],
    ["the comment before it", COMMENT + EMPTY],
    ["a comment that only starts after it", EMPTY + paragraph(START + TEXT + END)],
    ["a mark before a footnote, which no text may precede", control(paragraph(END + NOTE))],
    [
      "a mark before an endnote behind a control inside",
      control(COMMENT + control(paragraph(TEXT)) + paragraph('<w:r><w:endnoteReference w:id="1"/></w:r>')),
    ],
  ])("changes nothing with %s", (_, xml) => {
    expect(fillControlsBeforeComments(xml)).toBe(xml);
  });

  it.each([
    ["the placeholder", EMPTY + COMMENT],
    ["the character without width", control(paragraph(END))],
  ])("adds %s only once", (_, xml) => {
    const once = fillControlsBeforeComments(xml);
    expect(once).not.toBe(xml);
    expect(fillControlsBeforeComments(once)).toBe(once);
  });
});
