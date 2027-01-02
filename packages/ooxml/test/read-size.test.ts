import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  appendRows,
  blocksOf,
  fillPlaceholders,
  headingStyles,
  pptxSlides,
  simplifyMergeFieldsIn,
  xlsxSheets,
} from "../src";
import { growth } from "./growth";
import { valuesOf } from "./sheet-values";

/*
 * Wie lange das Lesen dauert, wenn viele Tags oder Elemente kein Ende haben. Der Server liest Dateien von Fremden in
 * seinem einzigen Thread; die Zeit muss mit der Eingabe linear wachsen.
 */
const pack = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));

/** Was sich wiederholt, was davor und dahinter steht und wie oft es dasteht, damit der Unterschied zu messen ist. */
type Case = [what: string, piece: string, before?: string, after?: string, n?: number];
const isLinear = (read: (xml: string) => unknown, [, piece, before = "", after = "", size = 1_000]: Case) =>
  expect(growth<string>(read, (n) => before + piece.repeat(n) + after, size)).toBeLessThan(30);
const slow = { timeout: 120_000 };

describe("a part of a .docx", () => {
  it.each<Case>([["tags without an end", "<w:p "]])("takes linear time for %s", slow, (...row) => {
    isLinear(blocksOf, row);
  });

  it("takes linear time for tables inside tables", slow, () => {
    const open = "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>abcdefghij</w:t></w:r></w:p>";
    const nested = (n: number) => open.repeat(n) + "</w:tc></w:tr></w:tbl>".repeat(n);
    expect(growth(blocksOf, nested, 4_000)).toBeLessThan(30);
  });

  const style = '<w:style w:type="paragraph" w:styleId="a">';
  it.each<Case>([
    ["styles without an end", style],
    ["tags of styles without an end", "<w:style "],
    ["outline levels without an end", "<w:outlineLvl ", style, "</w:style>"],
    ["names without an end", "<w:name ", style, "</w:style>"],
  ])("takes linear time for %s", slow, (...row) => {
    isLinear(headingStyles, row);
  });

  const begin = '<w:r><w:fldChar w:fldCharType="begin"/></w:r>';
  const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  it.each<Case>([
    ["fields without an end", begin, "", "", 300],
    ["runs without an end", "<w:r>"],
    ["tags of runs without an end", "<w:r "],
    ["field characters without an end", "<w:fldChar ", "<w:r>", "</w:r>"],
    ["instructions without an end", "<w:instrText>", begin, end],
  ])("takes linear time for merge fields with %s", slow, (...row) => {
    isLinear(simplifyMergeFieldsIn, row);
  });
});

describe("a workbook", () => {
  const sheet = '<sheet name="A" r:id="r1"/>';
  const used = '"/><cellXfs><xf numFmtId="200"/></cellXfs>';
  const reading = (part: string) => (xml: string) =>
    xlsxSheets(pack({ "xl/workbook.xml": sheet, [part]: xml }));

  it.each<[part: string, ...Case]>([
    ["xl/sharedStrings.xml", "strings without an end", "<si>", "", "", 2_000],
    ["xl/sharedStrings.xml", "texts without an end", "<t>", "<si>", "</si>"],
    ["xl/sharedStrings.xml", "phonetic hints without an end", "<rPh>", "<si>", "</si>"],
    ["xl/workbook.xml", "sheets without an end", "<sheet "],
    ["xl/_rels/workbook.xml.rels", "relationships without an end", "<Relationship "],
    ["xl/styles.xml", "number formats without an end", "<numFmt "],
    ["xl/styles.xml", "lists of formats without an end", "<cellXfs>"],
    ["xl/styles.xml", "brackets without an end", "[", '<numFmt numFmtId="200" formatCode="', used, 8_000],
    ["xl/worksheets/sheet1.xml", "tags of rows without an end", "<row "],
    ["xl/worksheets/sheet1.xml", "rows without an end", "<row>"],
    ["xl/worksheets/sheet1.xml", "cells without an end", "<c>", "<row>", "</row>"],
    ["xl/worksheets/sheet1.xml", "values without an end", "<v>", "<row><c>", "</c></row>"],
  ])("takes linear time for %s with %s", slow, (part, ...row) => {
    isLinear(reading(part), row);
  });

  it("takes linear time for many cells with the same long text", slow, () => {
    const many = (n: number) =>
      pack({
        "xl/workbook.xml": sheet,
        "xl/sharedStrings.xml": `<si><t>${" ".repeat(20 * n)}x</t></si>`,
        "xl/worksheets/sheet1.xml": '<row><c r="A1" t="s"><v>0</v></c></row>'.repeat(n),
      });
    expect(growth(xlsxSheets, many, 1_000)).toBeLessThan(30);
  });

  it("takes linear time for many sheets and as many relationships", slow, () => {
    const many = (n: number) =>
      pack({
        "xl/workbook.xml": sheet.repeat(n),
        "xl/_rels/workbook.xml.rels": '<Relationship Id="other" Target="a.xml"/>'.repeat(n),
      });
    expect(growth(xlsxSheets, many, 300)).toBeLessThan(30);
  });

  it("reads a part once, however many sheets name it", slow, () => {
    const many = (n: number) =>
      pack({
        "xl/workbook.xml": sheet.repeat(n),
        "xl/_rels/workbook.xml.rels": '<Relationship Id="r1" Target="a.xml"/>',
        "xl/a.xml": "<row><c><v>1</v></c></row>".repeat(n),
      });
    expect(growth(xlsxSheets, many, 100)).toBeLessThan(30);
    expect(xlsxSheets(many(2)).map(valuesOf)).toEqual(Array(2).fill([["1"], ["1"]]));
  });

  it.each<[part: string, ...Case]>([
    ["xl/workbook.xml", "sheets without an end", "<sheet "],
    ["xl/worksheets/sheet1.xml", "rows without an end", "<row "],
  ])("takes linear time to append rows to %s with %s", slow, (part, ...row) => {
    isLinear((xml) => appendRows(pack({ "xl/workbook.xml": sheet, [part]: xml }), [["a"]]), row);
  });

  it.each<Case>([
    ["tags of formulas without an end", "<f "],
    ["formulas without an end", "<f>"],
  ])("takes linear time to fill a template with %s", slow, (...row) => {
    isLinear((xml) => fillPlaceholders(pack({ "xl/worksheets/sheet1.xml": xml }), { a: "b" }), row);
  });

  it("keeps the placeholders before a formula without an end fillable", () => {
    const { bytes } = fillPlaceholders(pack({ "xl/worksheets/sheet1.xml": "<v>[a]</v><f>[a]" }), { a: "b" });
    expect(strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"] ?? new Uint8Array())).toBe(
      "<v>b</v><f>[a]",
    );
  });
});

describe("a presentation", () => {
  const presentation = (slide: string, slides = '<p:sldId id="256" r:id="r1"/>') =>
    pack({
      "ppt/presentation.xml": slides,
      "ppt/_rels/presentation.xml.rels": '<Relationship Id="r1" Target="slides/slide1.xml"/>',
      "ppt/slides/slide1.xml": slide,
    });

  it.each<Case>([
    ["shapes without an end", "<p:sp>"],
    ["shapes that end as something else", "<p:sp>", "", "</p:graphicFrame>"],
    ["paragraphs without an end", "<a:p>", "<p:sp>", "</p:sp>"],
    ["texts without an end", "<a:t>", "<p:sp><a:p>", "</a:p></p:sp>"],
  ])("takes linear time for %s", slow, (...row) => {
    isLinear((xml) => pptxSlides(presentation(xml)), row);
  });

  it("takes linear time for slides without an end", slow, () => {
    isLinear((xml) => pptxSlides(presentation("", xml)), ["", "<p:sldId "]);
  });

  // Eine Folie hat ihren eigenen Teil (ECMA-376 Part 1, 13.3.8).
  it("reads a slide once, however often the presentation names it", () => {
    const slide = "<p:sp><a:p><a:r><a:t>Text</a:t></a:r></a:p></p:sp>";
    const bytes = presentation(slide, '<p:sldId id="256" r:id="r1"/><p:sldId id="257" r:id="r1"/>');
    expect(pptxSlides(bytes)).toEqual([{ title: undefined, paragraphs: ["Text"], notes: [] }]);
  });
});
