import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { prepareOdt as separateOdtSections, withoutEmptyFirstPages, withSectionHeaders } from "../src";
import { growth } from "./growth";

/* Angriffe über eine .odt von Fremden: Sie läuft im Hauptthread der Seite, danach durch x2t. */
const stylesOf = (odt: Uint8Array) => strFromU8(unzipSync(odt)["styles.xml"] ?? new Uint8Array());
const styles = (layouts: string, pages: string) =>
  `<office:automatic-styles>${layouts}</office:automatic-styles><office:master-styles>${pages}</office:master-styles>`;
const page = '<style:master-page style:name="p" style:page-layout-name="G"/>';

describe("separateOdtSections", () => {
  // x2t braucht rund 300 Byte je Element: Ab etwa 8 MB Kopien endet es mit einem Fehler, und die Datei, die sich
  // vorher in 0,3 s öffnete, öffnet sich nicht mehr.
  it("does not turn a small file into one the converter cannot hold", () => {
    const layout = `<style:page-layout style:name="G">${"<a/>".repeat(8_000)}</style:page-layout>`;
    const odt = zipSync({ "styles.xml": strToU8(styles(layout, page.repeat(1_000))) }, { level: 9 });
    expect(odt.length).toBeLessThan(2_000);
    expect(stylesOf(separateOdtSections(odt)).length).toBeLessThan(2 * 1024 * 1024);
  });

  // Jeder Abschnitt bekäme beim Speichern eigene Kopfzeilen; ab etwa 2.700 bricht x2t ab, und nichts wäre gespeichert.
  it.each<[string, number]>([
    ["thousands of page styles", 3_000],
    ["two page styles in turn", 2],
  ])("does not separate %s that the converter could not save", (_, count) => {
    const each = (n: number, xml: (at: number) => string) =>
      Array.from({ length: n }, (_, at) => xml(at)).join("");
    const pages = each(
      count,
      (at) =>
        `<style:master-page style:name="p${at}" style:page-layout-name="G"><style:header><text:p>Kopf ${at}</text:p></style:header></style:master-page>`,
    );
    const starts = each(count, (at) => `<style:style style:name="s${at}" style:master-page-name="p${at}"/>`);
    const odt = (paragraphs: number) =>
      zipSync({
        "styles.xml": strToU8(styles('<style:page-layout style:name="G"><a/></style:page-layout>', pages)),
        // Die Hälfte erbt die Seitenvorlage, wie bei Absätzen, die in LibreOffice von Hand formatiert sind.
        "content.xml": strToU8(
          `${starts}<style:style style:name="P1" style:parent-style-name="s0"/>${each(paragraphs, (at) => `<text:p text:style-name="${at % 2 ? `s${at % count}` : "P1"}"/>`)}`,
        ),
      });
    const large = odt(3_000);
    expect(separateOdtSections(large)).toBe(large);
    const small = odt(300);
    expect(separateOdtSections(small)).not.toBe(small);
  });

  // Für XML und x2t ist das dieselbe Datei; die Suche nach Seitenanfängen und Rückkehr muss sie ebenso lesen oder ablehnen.
  describe("whatever way the names are written", () => {
    const start = (at: string, name = `s${at}`) =>
      `<style:style style:name="${name}" style:family="paragraph" style:master-page-name="${at}"/>`;
    const both = start("A") + start("B");
    const COMMENT = "<office:annotation><text:p>K</text:p></office:annotation>";
    const isSeparated = (header: string, content: string) => {
      const pages = ["A", "B"].map(
        (name) =>
          `<style:master-page style:name="${name}" style:page-layout-name="G"><style:header><text:p>${header}</text:p></style:header></style:master-page>`,
      );
      const layout = '<style:page-layout style:name="G"><a/></style:page-layout>';
      const odt = zipSync({
        "styles.xml": strToU8(styles(layout, pages.join(""))),
        "content.xml": strToU8(content),
      });
      return separateOdtSections(odt) !== odt && stylesOf(separateOdtSections(odt)).includes("kopie");
    };
    const inTurn = '<text:p text:style-name="sA"/><text:p text:style-name="sB"/>';

    it.each([
      ["double quotes", both],
      ["single quotes", both.replace(/master-page-name="(.)"/g, "master-page-name='$1'")],
      ["a line break before the attribute", both.replaceAll(" style:m", "\nstyle:m")],
      ["character references", start("A", "s&#65;") + start("B", "s&#66;")],
    ])("does not separate them with %s", (_, starts) => {
      expect(isSeparated("k".repeat(1_000), starts + inTurn.repeat(2_000))).toBe(false);
      expect(isSeparated(COMMENT, starts + inTurn + inTurn)).toBe(false);
    });

    it("does not take the end of the text for that of deleted text", () => {
      const content = `${both}${inTurn}${inTurn}<!-- </text:tracked-changes> -->`;
      expect(isSeparated(COMMENT, content)).toBe(false);
    });

    it("finds a long header behind a line break in the page style", () => {
      const pages = ["B", "A", "C"].map(
        (name) =>
          `<style:master-page style:name="${name}" style:page-layout-name="G"><style:header><text:p>${name === "B" ? "k".repeat(1_000) : ""}</text:p></style:header></style:master-page>`,
      );
      const odt = zipSync({
        "styles.xml": strToU8(
          styles('<style:page-layout style:name="G"><a/></style:page-layout>', pages.join("")).replace(
            "<style:master-page ",
            "<style:master-page\n",
          ),
        ),
        // So wenige, dass erst die lange Kopfzeile über die Grenze führt.
        "content.xml": strToU8(both + inTurn.repeat(500)),
      });
      expect(separateOdtSections(odt)).toBe(odt);
    });

    it("counts tables that begin a page", () => {
      const table = '<table:table table:style-name="sB"></table:table>';
      expect(isSeparated("k".repeat(1_000), both + inTurn + table.repeat(4_000))).toBe(false);
    });

    it("separates an ordinary text that comes back to a page style", () => {
      expect(isSeparated("Kopf", both + inTurn + inTurn)).toBe(true);
    });
  });

  // Die Kopie nähme das `-->` nicht mit oder landete selbst im Kommentar: kaputtes XML, alle Kopfzeilen weg.
  it.each([
    [
      "a comment that ends inside a page format",
      '<style:page-layout style:name="G"><a/></style:page-layout><!-- <style:page-layout style:name="G"> --><b/><!-- </style:page-layout> -->',
    ],
    [
      "CDATA with the end of a page format",
      '<style:page-layout style:name="G"><![CDATA[</style:page-layout>]]></style:page-layout>',
    ],
    [
      "a comment with the end of the styles",
      '<style:page-layout style:name="G"><a/></style:page-layout><!-- </office:automatic-styles> -->',
    ],
    [
      "an instruction with the end of the styles",
      '<style:page-layout style:name="G"><a/></style:page-layout><?x </office:automatic-styles> ?>',
    ],
  ])("leaves %s to the converter", (_, layouts) => {
    const odt = zipSync({ "styles.xml": strToU8(styles(layouts, page.repeat(2))) });
    expect(stylesOf(separateOdtSections(odt))).toBe(stylesOf(odt));
  });
});

/* Beim Speichern: Ein Bild voller Nullen kommt durch x2t unverändert an und packt sich auf ein Tausendstel. */
describe("a picture that unpacks to more than the limit", { timeout: 60_000 }, () => {
  const picture = new Uint8Array(200 * 1024 * 1024);
  const refs = '<w:sectPr><w:headerReference r:id="a"/><w:footerReference r:id="b"/></w:sectPr>';

  it("is not unpacked in the page before the converter", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const layout = '<style:page-layout style:name="G"><a/></style:page-layout>';
    const odt = zipSync({ "styles.xml": strToU8(styles(layout, page.repeat(2))), "Pictures/a.png": picture });
    expect(separateOdtSections(odt)).toBe(odt);
  });

  it("is not unpacked in the page on the way to the .odt", () => {
    const docx = zipSync({ "word/document.xml": strToU8(refs + refs), "word/media/a.png": picture });
    expect(() => withSectionHeaders(docx)).toThrow("holds more than");
  });

  it("is not unpacked in the page after it", () => {
    const first =
      '<style:master-page style:name="Standard"><style:header-first></style:header-first></style:master-page>';
    const odt = zipSync({ "styles.xml": strToU8(first), "Pictures/a.png": picture });
    expect(() => withoutEmptyFirstPages(odt, [false, false])).toThrow("holds more than");
  });
});

// x2t schriebe sie zu jedem Abschnitt neu: 1.000 Abschnitte aus einer .odt von 19 KB dauerten 20 s und endeten im Absturz.
it("leaves many sections with long headers to the converter as they are", () => {
  const refs = '<w:sectPr><w:headerReference r:id="a"/><w:footerReference r:id="b"/></w:sectPr>';
  const docx = (length: number) =>
    zipSync({
      "word/document.xml": strToU8(refs.repeat(1_000)),
      "word/header1.xml": strToU8("k".repeat(length)),
    });
  const long = docx(1_000_000);
  expect(withSectionHeaders(long)).toEqual({ docx: long, firstPages: [] });
  expect(withSectionHeaders(docx(100_000)).firstPages).toHaveLength(1_000);
});

// So schreibt x2t einen Abschnitt ohne Kopf- und Fußzeile; 80.000 davon passen in eine .odt von 27 KB.
it("takes linear time for the page styles of many sections", { timeout: 120_000 }, () => {
  const saved = (n: number) => {
    const pages = Array.from(
      { length: n },
      (_, at) =>
        `<style:master-page style:name="MasterPage${at + 2}" style:page-layout-name="Mpm${at + 2}"/>`,
    );
    const odt = zipSync({ "styles.xml": strToU8(pages.join("")) });
    return { odt, firstPages: Array<boolean>(n).fill(false) };
  };
  expect(growth(({ odt, firstPages }) => withoutEmptyFirstPages(odt, firstPages), saved, 6_000)).toBeLessThan(
    30,
  );
});
