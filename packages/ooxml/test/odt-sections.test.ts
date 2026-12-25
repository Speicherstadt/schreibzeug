import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdt as separateOdtSections, withoutEmptyFirstPages, withSectionHeaders } from "../src";

const pack = (part: string, xml: string) => zipSync({ [part]: strToU8(xml) });
const read = (file: Uint8Array, part: string) => strFromU8(unzipSync(file)[part] ?? new Uint8Array());

describe("separateOdtSections", () => {
  const layout = (name: string) =>
    `<style:page-layout style:name="${name}"><style:page-layout-properties fo:margin-left="2cm"/></style:page-layout>`;
  const page = (name: string, of: string) =>
    `<style:master-page style:name="${name}" style:page-layout-name="${of}"/>`;
  const styles = (layouts: string, pages: string) =>
    `<office:automatic-styles>${layouts}</office:automatic-styles><office:master-styles>${pages}</office:master-styles>`;
  const separated = (xml: string) => read(separateOdtSections(pack("styles.xml", xml)), "styles.xml");

  // Sonst sind sie für x2t ein Abschnitt, und überall gilt die Kopfzeile des letzten.
  it("gives every page style a page format of its own", () => {
    const pages = page("Standard", "A") + page("Zwei", "A") + page("Drei", "B") + page("Vier", "A");
    expect(separated(styles(layout("A") + layout("B"), pages))).toBe(
      styles(
        layout("A") + layout("B") + layout("kopie1") + layout("kopie2"),
        page("Standard", "A") + page("Zwei", "kopie1") + page("Drei", "B") + page("Vier", "kopie2"),
      ),
    );
  });

  it("takes no name that is there already", () => {
    const pages = page("Standard", "A") + page("Zwei", "A") + page("Drei", "kopie1");
    const names = [
      ...separated(styles(layout("A") + layout("kopie1"), pages)).matchAll(
        /<style:page-layout style:name="([^"]*)"/g,
      ),
    ];
    expect(new Set(names.map(([, name]) => name)).size).toBe(3);
  });

  it("returns the same bytes when there is nothing to separate", () => {
    const odt = pack(
      "styles.xml",
      styles(layout("A") + layout("B"), page("Standard", "A") + page("Zwei", "B")),
    );
    expect(separateOdtSections(odt)).toBe(odt);
  });

  // Steht ein Kommentar in der Kopfzeile mehrerer Abschnitte, stürzt die Engine beim Tippen ab.
  it("separates page styles with a comment in a header only when the text does not come back to one", () => {
    const commented = page("Standard", "A").replace(
      "/>",
      "><style:header><text:p><office:annotation>K</office:annotation>Kopf</text:p></style:header></style:master-page>",
    );
    const beginning = (...names: string[]) =>
      zipSync({
        "styles.xml": strToU8(styles(layout("A"), commented + page("Zwei", "A"))),
        "content.xml": strToU8(
          ["Standard", "Zwei"]
            .map(
              (name) =>
                `<style:style style:name="In${name}" style:family="paragraph" style:master-page-name="${name}"/>`,
            )
            .concat(names.map((name) => `<text:p text:style-name="In${name}"/>`))
            .join(""),
        ),
      });
    const back = beginning("Standard", "Zwei", "Standard");
    expect(separateOdtSections(back)).toBe(back);
    const once = beginning("Standard");
    expect(read(separateOdtSections(once), "styles.xml")).toContain('"kopie1"');
  });

  it("leaves a file it cannot read to the converter", () => {
    const broken = strToU8("kein Archiv");
    expect(separateOdtSections(broken)).toBe(broken);
  });

  it("does not multiply a huge page format", () => {
    const huge = layout("A").replace("2cm", "2".repeat(1024 * 1024));
    const odt = pack("styles.xml", styles(huge, page("Eins", "A").repeat(200)));
    expect(separateOdtSections(odt)).toBe(odt);
  });
});

describe("withSectionHeaders", () => {
  const refs =
    '<w:headerReference w:type="default" r:id="r1"/><w:footerReference w:type="default" r:id="r2"/>';
  const section = (inner: string) => `<w:sectPr>${inner}</w:sectPr>`;
  const OFF = '<w:titlePg w:val="0"/>';
  const headers = (...sections: string[]) => {
    const { docx, firstPages } = withSectionHeaders(pack("word/document.xml", sections.join("<w:p/>")));
    return { sections: read(docx, "word/document.xml").split("<w:p/>"), firstPages };
  };

  it("adds a switched off first page to every section with a header and a footer", () => {
    expect(headers(section(refs), section(refs))).toEqual({
      sections: [section(refs + OFF), section(refs + OFF)],
      firstPages: [false, false],
    });
  });

  it("keeps a real first page and says which section has one", () => {
    const [on, off] = [section(`${refs}<w:titlePg/>`), section(`${refs}<w:titlePg w:val="false"/>`)];
    expect(headers(on, off)).toEqual({ sections: [on, off], firstPages: [true, false] });
  });

  // x2t schreibt sie ohne Zutun; mit bekämen sie eine leere Fußzeile.
  it("leaves sections alone as long as there are only headers", () => {
    const header = section('<w:headerReference w:type="default" r:id="r1"/>');
    expect(headers(header, section(refs)).sections).toEqual([header, section(refs + OFF)]);
    expect(headers(header, header).sections).toEqual([header, header]);
  });

  it("keeps the headers of every section when only one has a footer", () => {
    const header = section('<w:headerReference w:type="default" r:id="r3"/>');
    const off = header.replace("</w:sectPr>", `${OFF}</w:sectPr>`);
    expect(headers(section(refs), header, header).sections).toEqual([section(refs + OFF), off, off]);
  });

  // Er bekäme einen Seitenumbruch.
  it("leaves a continuous section without headers of its own alone", () => {
    const joined = section('<w:type w:val="continuous"/>');
    expect(headers(section(refs), joined, section("")).sections).toEqual([
      section(refs + OFF),
      joined,
      section(OFF),
    ]);
  });

  const columns = (count: number, inner = "") =>
    section(`${inner}<w:type w:val="continuous" /><w:cols w:num="${count}" w:equalWidth="1"></w:cols>`);

  // x2t schriebe ihn als Bereich im Text der vorigen Seite, und seine Kopfzeile fehlte.
  it("starts a page for a section with headers of its own and other columns", () => {
    const onNextPage = (count: number) =>
      columns(count, refs)
        .replace('"continuous" /', '"nextPage"/')
        .replace("</w:sectPr>", `${OFF}</w:sectPr>`);
    const first = columns(1, refs).replace("</w:sectPr>", `${OFF}</w:sectPr>`);
    expect(headers(columns(1, refs), columns(2, refs), columns(1, refs))).toEqual({
      sections: [first, onNextPage(2), onNextPage(1)],
      firstPages: [false, false, false],
    });
  });

  it("says which sections get no page style because only their columns differ", () => {
    const on = columns(1, `${refs}<w:titlePg/>`);
    const unequal = section(
      '<w:type w:val="continuous"/><w:cols w:num="3" w:equalWidth="0"><w:col w:w="1"/><w:col w:w="2"/></w:cols>',
    );
    expect(headers(on, columns(2), unequal, columns(1), section(refs)).firstPages).toEqual([
      true,
      undefined,
      false,
      undefined,
      false,
    ]);
  });

  it("leaves a document with one section alone", () => {
    const docx = pack("word/document.xml", columns(2, `${refs}<w:titlePg/>`));
    const { docx: same, firstPages } = withSectionHeaders(docx);
    expect(same).toBe(docx);
    const odt = pack(
      "styles.xml",
      '<style:master-page style:name="Standard"><style:header-first/></style:master-page>',
    );
    expect(withoutEmptyFirstPages(odt, firstPages)).toBe(odt);
  });

  it("does not take a tracked change of a section for a section", () => {
    const changed = section(
      `${refs}<w:sectPrChange w:id="1"><w:sectPr><w:titlePg/></w:sectPr></w:sectPrChange>`,
    );
    expect(headers(changed, section(refs)).firstPages).toEqual([false, false]);
  });
});

describe("withoutEmptyFirstPages", () => {
  const first = "<style:header-first><text:p/></style:header-first><style:footer-first/>";
  const page = (name: string, inner: string) =>
    `<style:master-page style:name="${name}"><style:header>K</style:header>${inner}</style:master-page>`;
  const cleaned = (xml: string, firstPages: (boolean | undefined)[]) =>
    read(withoutEmptyFirstPages(pack("styles.xml", xml), firstPages), "styles.xml");

  it("removes them from sections without a first page of their own", () => {
    const pages = (...inner: string[]) =>
      ["Standard", "MasterPage2", "MasterPage3"].map((name, at) => page(name, inner[at] ?? "")).join("");
    expect(cleaned(pages(first, first, first), [false, false])).toBe(pages());
    expect(cleaned(pages(first, first, first), [true, false])).toBe(pages("", first, ""));
    expect(cleaned(pages(first, first, first), [false, true])).toBe(pages(first, "", first));
  });

  // So schreibt x2t einen Abschnitt ohne Kopf- und Fußzeile.
  it("counts a page style without content as a section", () => {
    const empty = '<style:master-page style:name="MasterPage3"/>';
    const pages = (last: string) =>
      page("Standard", "") + page("MasterPage2", first) + empty + page("MasterPage4", last);
    expect(cleaned(pages(first), [true, false, false])).toBe(pages(""));
  });

  it("does not count a section that got no page style", () => {
    const pages = (second: string) => page("MasterPage2", first) + page("MasterPage3", second);
    expect(cleaned(pages(first), [true, undefined, false])).toBe(pages(""));
  });

  it("refuses to guess when page styles and sections do not match", () => {
    expect(() => cleaned(page("MasterPage2", first), [true, false])).toThrow("1 page styles for 2 sections");
  });
});
