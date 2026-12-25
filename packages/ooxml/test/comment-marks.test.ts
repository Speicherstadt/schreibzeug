import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { MAX_UNZIPPED_BYTES, prepareComments } from "../src";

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

  // LibreOffice schreibt für eine Stelle ohne markierten Text nur den Verweis. Ein Anfang ohne Ende ist ebenfalls
  // eine Stelle, ohne markierten Text (ISO/IEC 29500-1, 17.13.4.4).
  it.each([
    ["both marks", ONE + REFERENCE + TWO, ONE + START + END + REFERENCE + TWO],
    ["the end", START + ONE + REFERENCE, START + END + ONE + REFERENCE],
    ["the start", ONE + END + REFERENCE, ONE + START + END + REFERENCE],
    ["the end, with the start behind the reference", REFERENCE + START + ONE, REFERENCE + START + END + ONE],
  ])("adds %s when missing", (_, before, after) => {
    expect(prepared(p(before))).toBe(p(after));
  });

  // Eine Vorlage mit Schleife (docxtpl) wiederholt den Verweis; zwei Paare eines Kommentars verträgt die Engine nicht.
  it("gives a comment that was copied with its paragraph marks only once", () => {
    const point = p(ONE + REFERENCE);
    expect(prepared(point + point)).toBe(p(ONE + START + END + REFERENCE) + point);
    const between = START + p(ONE) + END + p(REFERENCE);
    expect(prepared(between + between)).toBe(p(START + ONE + END) + p(REFERENCE) + between);
  });

  // Auch dann stünden zwei Anfänge desselben Kommentars in Absätzen.
  it("moves no mark of a comment that has the same one in a paragraph further on", () => {
    const copied = START + p(ONE) + END + p(REFERENCE) + p(START + TWO + END + REFERENCE);
    expect(prepared(copied)).toBe(copied);
    const onlyStart = START + p(ONE) + END + p(REFERENCE) + p(START + TWO);
    expect(prepared(onlyStart)).toBe(START + p(ONE + END) + p(REFERENCE) + p(START + TWO));
  });

  it("adds an end to a start between paragraphs", () => {
    expect(prepared(START + p(ONE) + p(TWO + REFERENCE))).toBe(p(START + END + ONE) + p(TWO + REFERENCE));
  });

  it("leaves the properties of a paragraph first", () => {
    const centered = '<w:pPr><w:jc w:val="center"/></w:pPr>';
    const changed = (before: string) => `<w:pPr><w:pPrChange>${before}</w:pPrChange></w:pPr>`;
    for (const properties of ["<w:pPr/>", `\n ${centered}`, changed("<w:pPr/>"), changed(centered)])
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
    ["word/document2.xml", "body"],
    ["word/header1.xml", "hdr"],
    ["word/footer2.xml", "ftr"],
    ["word/footnotes.xml", "footnote"],
    ["word/endnotes.xml", "endnote"],
  ])("moves them in %s", (part, root) => {
    expect(prepared(START + p(ONE) + END, part, root)).toBe(p(START + ONE + END));
    // Danach kommt im selben Teil kein Absatz mehr.
    expect(prepared(p(ONE) + START + END, part, root)).toBe(p(ONE + START + END));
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
    ["a comment with both marks", p(START + ONE + END + REFERENCE)],
    ["no paragraph for the marks", START + END],
  ])("returns the same bytes with %s", (_, inside) => {
    const docx = pack("word/document.xml", `<w:body>${inside}</w:body>`);
    expect(prepareComments(docx)).toBe(docx);
  });

  // `<a></a>` ist in XML dasselbe wie `<a/>`; bliebe ein Ende-Tag allein stehen, verlöre die Engine den Text.
  it("moves marks with an end tag of their own as a whole", () => {
    const long = (mark: string) => mark.replace(/<(.*?)( .*)\/>/, "<$1$2></$1>");
    const [start, end] = [long(START), long(END).replace('"0"', '"1"')];
    expect(prepared(p(ONE) + start + end + p(TWO))).toBe(p(ONE + end) + p(start + TWO));
    expect(prepared(p(REFERENCE + start + ONE))).toBe(p(REFERENCE + start + END + ONE));
  });

  it("leaves a file that would unpack to more than 128 MB as it is", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const parts = { "word/document.xml": strToU8(START + p(ONE) + END) };
    const docx = zipSync({ ...parts, "word/media/a.bmp": new Uint8Array(MAX_UNZIPPED_BYTES) }, { level: 0 });
    // Ohne toBe(docx): Den Unterschied zweier so großer Dateien auszugeben, dauerte Minuten.
    expect(prepareComments(docx) === docx).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("returns what is not a .docx as it is", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = new Uint8Array([1, 2, 3]);
    expect(prepareComments(broken)).toBe(broken);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("reads a tag to its end when an attribute contains one", () => {
    const paragraph = `<w:p w:x="a>b" w:y='c>d'>${ONE}</w:p>`;
    expect(prepared(START + paragraph + END)).toBe(paragraph.replace(ONE, START + ONE + END));
  });

  // Tags darin sind keine: Lieber fehlt der Kommentar als Text.
  it.each(["<w:r><w:t><![CDATA[a</w:p>b]]></w:t></w:r>", `<!-- ${START} -->`])(
    "leaves a part with %s as it is",
    (inside) => {
      expect(prepared(p(inside) + START + p(ONE) + END)).toBe(p(inside) + START + p(ONE) + END);
    },
  );

  it("moves a mark with its end tag on the next line as a whole", () => {
    const [start, end] = [START, END].map((mark) => mark.replace(/<(\S+)(.*)\/>/, "<$1$2>\n</$1\n>"));
    expect(prepared(start + p(ONE) + end)).toBe(p(start + ONE + end));
  });

  it("leaves a mark with something inside where it is", () => {
    const inside = `${p(ONE)}${START.replace("/>", ">")}<w:sdt>${p(TWO)}</w:sdt></w:commentRangeStart>${p(ONE)}`;
    expect(prepared(inside)).toBe(inside);
  });

  it("leaves a part with a document type as it is", () => {
    const xml = `<!DOCTYPE d [<!ENTITY a "<w:commentReference w:id='0'/>">]><w:body>${p(ONE)}</w:body>`;
    const docx = pack("word/document.xml", xml);
    expect(prepareComments(docx)).toBe(docx);
  });

  it.each(["\tw:id", "\nw:id", " w:id = "])("finds the comment of a mark with %j", (attribute) => {
    const spaced = (mark: string) =>
      mark.replace(/ w:id=?/, attribute.includes("=") ? attribute : `${attribute}=`);
    const inside = p(spaced(START) + ONE + spaced(END) + REFERENCE);
    expect(prepared(inside)).toBe(inside);
  });

  it("moves no mark into another footnote or out of a text box", () => {
    const notes = (first: string) => `<w:footnote>${first}</w:footnote><w:footnote>${p(TWO)}</w:footnote>`;
    const inFirst = notes(`${START}<w:p/>${END}`);
    expect(prepared(inFirst, "word/footnotes.xml", "footnotes")).toBe(inFirst);
    const box = p(ONE) + p(`<w:r><w:txbxContent>${END}${p(TWO)}</w:txbxContent></w:r>`);
    expect(prepared(box)).toBe(box.replace(END + p(TWO), p(END + TWO)));
  });

  it.each([
    ["commented paragraphs", (START + p(ONE) + END).repeat(50_000)],
    [
      "comments on the same place",
      Array.from({ length: 20_000 }, (_, id) => `<w:commentRangeStart w:id="${id}"/>`).join("") +
        Array.from({ length: 20_000 }, (_, id) => `<w:commentRangeEnd w:id="${id}"/>`).join("") +
        p(ONE),
    ],
    ["references without marks", p(REFERENCE.repeat(20_000))],
    ["tags that do not end", "<w:p ".repeat(80_000)],
    ["quotes that do not end", '<w:p a="'.repeat(80_000)],
  ])("takes many %s without delay", (_, inside) => {
    const docx = pack("word/document.xml", `<w:body>${START}${inside}</w:body>`);
    const started = performance.now();
    prepareComments(docx);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  // Das Verzeichnis nennt die Zahl der Einträge zweimal (APPNOTE 4.3.16). Wer beide verschieden angibt,
  // darf die Grenze nicht umgehen.
  it("unpacks no more than the limit when the archive names two different numbers of entries", () => {
    const docx = zipSync({
      "word/document.xml": strToU8(`<w:body>${START + p(ONE) + END}</w:body>`),
      "word/media/bomb.bin": new Uint8Array(MAX_UNZIPPED_BYTES + 1),
    });
    new DataView(docx.buffer).setUint16(docx.length - 22 + 10, 1, true);
    const opened = prepareComments(docx);
    const sizes: number[] = [];
    unzipSync(opened, {
      filter: ({ originalSize }) => {
        sizes.push(originalSize);
        return false;
      },
    });
    // Unverändert zurück, oder neu gepackt ohne den versteckten Eintrag.
    expect(opened === docx || Math.max(...sizes) <= MAX_UNZIPPED_BYTES).toBe(true);
  });
});
