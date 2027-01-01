import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdp, prepareOds, prepareOdt } from "../src";
import { withWholeCharacters } from "../src/odf-characters";
import { growth } from "./growth";

type Prepare = (file: Uint8Array) => Uint8Array;

const fileWith = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));
const partOf = (file: Uint8Array, name = "content.xml") =>
  strFromU8(unzipSync(file)[name] ?? new Uint8Array());
const prepared = (xml: string, prepare: Prepare = prepareOds) =>
  partOf(prepare(fileWith({ "content.xml": xml })));

/** Was x2t daraus macht: Es liest ganze Zeichen und schreibt von jedem nur 16 Bit (`utf8::utf16to8`). */
const byX2t = (xml: string) =>
  String.fromCharCode(...Array.from(xml, (character) => (character.codePointAt(0) ?? 0) & 0xffff));

const SAMPLES = ["😀", "👍🏽", "👨‍👩‍👧", "🇩🇪", "𠮷", "𝄞", "\u{10000}", "\u{2d800}", "\u{10ffff}"];

describe("characters beyond U+FFFF in OpenDocument", () => {
  it.each(SAMPLES)("reach x2t so that it writes %s", (text) => {
    const xml = `<text:p text:style-name="${text}">ä ${text} €</text:p>`;
    expect(byX2t(prepared(xml))).toBe(xml);
  });

  it.each([
    ["decimal", "&#128512;"],
    ["hexadecimal", "&#x1F600;"],
    ["hexadecimal with small letters and zeros", "&#x0001f600;"],
  ])("are read from a %s reference", (_, reference) => {
    expect(byX2t(prepared(`<text:p>a${reference}b</text:p>`))).toBe("<text:p>a😀b</text:p>");
  });

  it.each<[string, Prepare]>([
    ["odt", prepareOdt],
    ["ods", prepareOds],
    ["odp", prepareOdp],
  ])("are kept in every part of an .%s that x2t reads", (_, prepare) => {
    const names = ["content.xml", "styles.xml", "meta.xml", "settings.xml", "Object 1/content.xml"];
    const file = prepare(
      fileWith(Object.fromEntries([...names, "other.xml"].map((name) => [name, "<a>😀</a>"]))),
    );
    for (const name of names) expect(byX2t(partOf(file, name))).toBe("<a>😀</a>");
    expect(partOf(file, "other.xml")).toBe("<a>😀</a>");
  });

  it.each([
    [
      "no such character",
      "<text:p>ä € &#228; &amp;#128512; &#xD83D; &#x110000; &#99999999999999999999;</text:p>",
    ],
    ["a reference that is text", "<text:p><![CDATA[&#128512;]]></text:p>"],
    // x2t sucht das Bild unter diesem Namen in der Datei.
    ["the name of a picture in the file", '<draw:image xlink:href="Pictures/😀&#128512;.png"/>'],
    ["another encoding", '<?xml version="1.0" encoding="windows-1252"?><a>😀</a>'],
  ])("leave the file as it is with %s", (_, xml) => {
    const file = fileWith({ "content.xml": xml });
    expect(prepareOds(file)).toBe(file);
  });

  it.each(["https://example.org/😀", "../Ordner/😀.odt", "#Blatt😀.A1", "/😀.odt"])(
    "are kept in a link to %s",
    (target) => {
      const xml = `<text:a xlink:href="${target}">a</text:a>`;
      expect(byX2t(prepared(xml))).toBe(xml);
    },
  );

  it("are kept in the list a cell offers, unless x2t would cut it", () => {
    const list = (entry: string) =>
      `<table:content-validation table:condition="of:cell-content-is-in-list(&quot;${entry}&quot;)"/>`;
    expect(byX2t(prepared(list("😀")))).toBe(list("😀"));
    expect(prepared(list("😀".repeat(128)))).toBe(list("😀".repeat(128)));
  });

  it.each([
    "😀",
    "&#1",
    ' xlink:href="',
    " xlink:href='#",
    "<text:p>",
    '<style:drop-cap a="',
    "<style:drop-cap/><text:p>&",
  ])("take the same time per character in a large file of %s", (piece) => {
    const read = (xml: string) => void withWholeCharacters(xml);
    expect(growth(read, (n) => piece.repeat(n), 1000)).toBeLessThan(24);
  });
});

/** x2t trennt die Initiale nach so vielen Zeichen ab, und halbiert bricht es die ganze Umwandlung ab. */
describe("a drop cap", () => {
  const style = (name: string, attributes: string) =>
    `<style:style style:name="${name}"><style:paragraph-properties><style:drop-cap${attributes}/></style:paragraph-properties></style:style>`;
  const paragraph = (name: string, inner: string) => `<text:p text:style-name="${name}">${inner}</text:p>`;
  const PLAIN = '<style:style style:name="P0"/>';
  /** Der Absatz, wie ihn x2t bekommt; `·` steht für ein geteiltes Zeichen. */
  const shown = (styles: string, body: string) =>
    prepared(`${styles}<office:body>${body}</office:body>`, prepareOdt)
      .replace(/^[\s\S]*<office:body>|<\/office:body>$/g, "")
      .replace(/[\u{1d800}-\u{1dbff}][\u{1dc00}-\u{1dfff}]/gu, "·");

  it.each([
    ["one character", ' style:length="1"', "😀😀b", "😀·b"],
    ["one character by default", "", "😀😀b", "😀·b"],
    ["two characters, one of them escaped", ' style:length="2"', "&amp;😀😀", "&amp;😀·"],
    ["a whole word", ' style:length="word"', "😀😀 b", "·· b"],
    // Zeichen unter U+0020 lässt x2t weg, bevor es zählt (`text::add_text`, OdfFile/Reader/Format/paragraph_elements.cpp).
    ["one character behind a line break", "", "\n&#10;&#x9;😀😀b", "\n&#10;&#x9;😀·b"],
  ])("of %s is not split", (_, attributes, text, expected) => {
    const styles = PLAIN + style("P1", attributes);
    expect(shown(styles, paragraph("P1", text))).toBe(paragraph("P1", expected));
    expect(shown(styles, paragraph("P1", `<text:span a="x>y">${text}</text:span>`))).toBe(
      paragraph("P1", `<text:span a="x>y">${expected}</text:span>`),
    );
    expect(shown(styles, paragraph("P0", text))).toBe(paragraph("P0", text.replaceAll("😀", "·")));
  });

  it("is not split when its style is escaped in another way", () => {
    expect(shown(PLAIN + style("P&amp;1", ""), paragraph("P&#38;1", "😀😀"))).toBe(
      paragraph("P&#38;1", "😀·"),
    );
    expect(shown(PLAIN + style("P&#49;", ""), paragraph("P1", "😀😀"))).toBe(paragraph("P1", "😀·"));
  });

  it("is not split in or after a text box in the same paragraph", () => {
    const box = (text: string) => `<draw:text-box>${paragraph("P0", text)}</draw:text-box>`;
    expect(shown(PLAIN + style("P1", ""), paragraph("P1", `${box("😀")}😀😀`))).toBe(
      paragraph("P1", `${box("😀")}😀·`),
    );
    expect(shown(PLAIN + style("P1", ""), paragraph("P1", box("😀")) + paragraph("P0", "😀"))).toBe(
      paragraph("P1", box("😀")) + paragraph("P0", "·"),
    );
  });
});
