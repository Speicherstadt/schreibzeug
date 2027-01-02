import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isArchiveTooLarge, xlsx, xlsxRows, xlsxSheets } from "../src";
import { valuesOf } from "./sheet-values";

describe("xlsxRows", () => {
  it("reads the sheets the package writes, formulas as their values where cached", () => {
    const bytes = xlsx([
      {
        name: "Kunden",
        rows: [
          ["Name", "Ort", "Betrag"],
          ["Anna Berger", "Bühl", 1234.5],
          ["Ben & Co.", "Baden-Baden", 7],
        ],
      },
      { name: "Zweites", rows: [["nicht gelesen"]] },
    ]);
    expect(xlsxRows(bytes)).toEqual([
      ["Name", "Ort", "Betrag"],
      ["Anna Berger", "Bühl", "1234,5"],
      ["Ben & Co.", "Baden-Baden", "7"],
    ]);
  });

  it("reads shared and inline strings, rich text, booleans and dates, and keeps gaps", () => {
    const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Datum</t></is></c></row>
      <row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="b"><v>1</v></c><c r="C3" s="1"><v>46318</v></c><c r="D3" s="2"><v>45000.75</v></c><c r="E3"/></row>
      <row r="4"><c r="A4" t="str"><f>A1&amp;"!"</f><v>Name!</v></c></row>
      <row r="5"><c r="A5"/></row>
    </sheetData></worksheet>`;
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(
        '<workbook><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(sheet),
      "xl/sharedStrings.xml": strToU8(
        '<sst><si><t>Name</t></si><si><r><t>Fr</t></r><r><rPr><b/></rPr><t xml:space="preserve">au Müller</t></r><rPh><t>x</t></rPh></si></sst>',
      ),
      "xl/styles.xml": strToU8(
        '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$-407]dd/mm/yyyy"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
      ),
    });
    expect(xlsxRows(bytes)).toEqual([
      ["Name", "", "Datum"],
      [],
      ["Frau Müller", "WAHR", "23.10.2026", "15.03.2023"],
      ["Name!"],
    ]);
  });

  it("leaves out cells and rows at the end that hold only spaces", () => {
    const inline = (reference: string, text: string) =>
      `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
    const sheet = `<worksheet><sheetData>
      <row r="1">${inline("A1", "Name")}${inline("B1", "  ")}<c r="C1" t="s"><v>0</v></c></row>
      <row r="2"><c r="A2" t="s"><v>0</v></c></row>
      <row r="3"><c r="A3" t="str"><f>" "</f><v> </v></c></row>
    </sheetData></worksheet>`;
    const bytes = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="A" sheetId="1"/></sheets></workbook>'),
      "xl/worksheets/sheet1.xml": strToU8(sheet),
      "xl/sharedStrings.xml": strToU8('<sst><si><t xml:space="preserve">   </t></si></sst>'),
    });
    expect(xlsxRows(bytes)).toEqual([["Name"]]);
  });
});

describe("xlsxSheets", () => {
  it("reads every sheet by its name, in the order of the tabs", () => {
    const bytes = xlsx([
      {
        name: "Preise & Mengen",
        rows: [
          ["Artikel", "Preis"],
          ["Stift", 1.5],
        ],
      },
      { name: "Leer", rows: [] },
      { name: "Notizen", rows: [["Hallo"]] },
    ]);
    expect(xlsxSheets(bytes).map((sheet) => ({ name: sheet.name, rows: valuesOf(sheet) }))).toEqual([
      {
        name: "Preise & Mengen",
        rows: [
          ["Artikel", "Preis"],
          ["Stift", "1,5"],
        ],
      },
      { name: "Leer", rows: [] },
      { name: "Notizen", rows: [["Hallo"]] },
    ]);
  });
});

describe("empty rows written as <row/>", () => {
  it("keep the rows below them in their place", () => {
    const files = unzipSync(xlsx([{ name: "S", rows: [["a"], [], ["c"]] }]));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"] ?? new Uint8Array());
    files["xl/worksheets/sheet1.xml"] = strToU8(
      sheet.replace('<row r="2"></row>', '<row r="2" ht="30" customHeight="1"/>'),
    );
    expect(valuesOf(xlsxSheets(zipSync(files))[0])).toEqual([["a"], [], ["c"]]);
  });
});

describe("a cell far away from the others", () => {
  const sheetWith = (rows: string) =>
    zipSync({
      "xl/workbook.xml": strToU8('<sheet name="A"/>'),
      "xl/worksheets/sheet1.xml": strToU8(rows),
    });
  const cell = (reference: string) => `<c r="${reference}"><v>1</v></c>`;

  it("is read at the last place of a sheet, without filling up what is before it", () => {
    const bytes = sheetWith(`<row r="2">${cell("B2")}</row><row r="1048576">${cell("XFD1048576")}</row>`);
    expect(xlsxSheets(bytes)[0]?.rows).toEqual([
      { number: 2, cells: [{ column: 1, text: "1" }] },
      { number: 1_048_576, cells: [{ column: 16_383, text: "1" }] },
    ]);
    expect(xlsxRows(bytes)).toHaveLength(1_048_576);
  });

  it("is not read beyond the last place of a sheet", () => {
    const rows = ["4000000000", "1048577", "0", "1.5", "x"].map(
      (number) => `<row r="${number}">${cell("A1")}</row>`,
    );
    const bytes = sheetWith(
      `<row r="1">${cell("A1")}${cell("XFE1")}${cell("ZZZZZZ1")}</row>${rows.join("")}`,
    );
    expect(xlsxSheets(bytes)[0]?.rows).toEqual([{ number: 1, cells: [{ column: 0, text: "1" }] }]);
    expect(xlsxRows(bytes)).toEqual([["1"]]);
  });

  it("does not fill up endless empty cells for a mail merge", () => {
    const bytes = sheetWith(`<row>${cell("XFD1")}</row>`.repeat(2_000));
    expect(() => xlsxRows(bytes)).toThrow(expect.toSatisfy(isArchiveTooLarge));
    expect(xlsxSheets(bytes)[0]?.rows).toHaveLength(2_000);
  });

  it("is read in the order of the sheet, whatever the order of the file", () => {
    const bytes = sheetWith(
      `<row r="5">${cell("C5")}${cell("A5")}</row><row r="2">${cell("B2")}</row><row>${cell("D6")}</row>`,
    );
    expect(xlsxSheets(bytes)[0]?.rows).toEqual([
      { number: 2, cells: [{ column: 1, text: "1" }] },
      {
        number: 5,
        cells: [
          { column: 0, text: "1" },
          { column: 2, text: "1" },
        ],
      },
      // Ohne Nummer folgt eine Zeile auf die unterste bisher.
      { number: 6, cells: [{ column: 3, text: "1" }] },
    ]);
  });

  it("comes from the first of two relationships with the same id", () => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8('<sheet name="A" r:id="r1"/>'),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationship Id="r1" Target="a.xml"/><Relationship Id="r1" Target="b.xml"/>',
      ),
      "xl/a.xml": strToU8(`<row>${cell("A1")}</row>`),
      "xl/b.xml": strToU8(`<row>${cell("B1")}</row>`),
    });
    expect(xlsxRows(bytes)).toEqual([["1"]]);
  });
});
