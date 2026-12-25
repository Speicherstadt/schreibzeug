import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdt, withoutEmptyFirstPages, withSectionHeaders } from "../src";
import { growth } from "./growth";

const LAYOUT = '<style:page-layout style:name="G"><a/></style:page-layout>';
const area = (kind: string, text: string) => `<style:${kind}><text:p>${text}</text:p></style:${kind}>`;
const page = (name: string, areas = "", next = "") =>
  `<style:master-page style:name="${name}" style:page-layout-name="G"${next && ` style:next-style-name="${next}"`}>${areas}</style:master-page>`;
const style = (name: string, pageStyle: string, properties = "") =>
  `<style:style style:name="${name}" style:family="paragraph" style:parent-style-name="Standard"${pageStyle && ` style:master-page-name="${pageStyle}"`}>${properties}</style:style>`;
const text = (name: string, content = "") => `<text:p text:style-name="${name}">${content}</text:p>`;
const SOFT = "<text:soft-page-break/>";
const BREAK = style("Umbruch", "", '<style:paragraph-properties fo:break-before="page"/>');

const TITLE = page("Titel", area("header", "Titelkopf"), "Folge");
const FOLLOWING = page("Folge", area("header", "Folgekopf") + area("footer", "Folgefuss"));

const odtOf = (pages: string, body: string, styles = style("P1", "Titel") + BREAK, common = "") =>
  zipSync({
    "styles.xml": strToU8(
      `<office:styles>${common}</office:styles><office:automatic-styles>${LAYOUT}</office:automatic-styles><office:master-styles>${pages}</office:master-styles>`,
    ),
    "content.xml": strToU8(
      `<office:automatic-styles>${styles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body>`,
    ),
  });
const partsOf = (odt: Uint8Array) => {
  const parts = unzipSync(odt);
  const of = (name: string) => strFromU8(parts[name] ?? new Uint8Array());
  return { content: of("content.xml"), styles: of("styles.xml") };
};
const prepared = (...file: Parameters<typeof odtOf>) => partsOf(prepareOdt(odtOf(...file)));
/** Die neuen Seitenvorlagen, je Name ihr Inhalt. */
const added = (styles: string) =>
  [
    ...styles.matchAll(
      /<style:master-page [^>]*style:name="kopie-titelseite-\d+"[^>]*>([\s\S]*?)<\/style:master-page>/g,
    ),
  ].map(([, inner]) => inner);

describe("a title page whose text runs on", () => {
  it("becomes the different first page of the page style behind it", () => {
    const { content, styles } = prepared(
      TITLE + FOLLOWING,
      text("P1", "Titel") + text("Standard", `Es geht ${SOFT}weiter`) + text("Standard", `Ende${SOFT}`),
    );
    expect(added(styles)).toEqual([
      area("header", "Folgekopf") +
        area("header-first", "Titelkopf") +
        area("footer", "Folgefuss") +
        "<style:footer-first><text:p/></style:footer-first>",
    ]);
    expect(content).toContain(
      '<office:text><text:p text:style-name="kopie-titelseite-1">Titel</text:p>' +
        text("Standard", "Es geht weiter") +
        text("Standard", "Ende"),
    );
    // Alles andere an der Formatvorlage bleibt.
    expect(content).toContain(
      '<style:style style:family="paragraph" style:parent-style-name="Standard" style:name="kopie-titelseite-1" style:master-page-name="kopie-titelseite-1">',
    );
  });

  it("keeps the headers of left pages", () => {
    const following = page("Folge", area("header", "Rechts") + area("header-left", "Links"));
    const { styles } = prepared(TITLE + following, text("P1") + text("Standard", SOFT));
    expect(added(styles)[0]).toContain(area("header-left", "Links"));
  });

  // Sonst wären zwei Kapitel hintereinander für x2t ein Abschnitt, und das zweite begänne auf keiner neuen Seite.
  it("gets a page style of its own each time", () => {
    const chapter = text("P1", "Kapitel") + text("Standard", SOFT);
    const { content, styles } = prepared(TITLE + FOLLOWING, chapter + chapter);
    expect(added(styles)).toHaveLength(2);
    expect([...content.matchAll(/<text:p text:style-name="(kopie[^"]*)"/g)].map(([, name]) => name)).toEqual([
      "kopie-titelseite-1",
      "kopie-titelseite-2",
    ]);
  });

  it("is found when a style from the styles pane begins it", () => {
    const { content } = prepared(
      TITLE + FOLLOWING,
      text("Titelblatt") + text("Standard", SOFT),
      "",
      style("Titelblatt", "Titel"),
    );
    expect(content).toContain('style:parent-style-name="Titelblatt"');
    expect(content).toContain('<text:p text:style-name="kopie-titelseite-1">');
  });

  const frame = `<draw:frame><draw:text-box>${text("P2", "Rahmen")}</draw:text-box></draw:frame>`;
  it("goes on behind a frame", () => {
    const { styles } = prepared(
      TITLE + FOLLOWING,
      text("P1", frame) + text("Standard", SOFT),
      style("P1", "Titel") + style("P2", "Folge"),
    );
    expect(added(styles)).toHaveLength(1);
  });

  // Zuletzt, falls anders als vorher: der Text ohne die Marke, wo dieselbe Vorlage folgt (unten).
  it.each<[string, string, string, string?]>([
    ["text that ends on the title page", TITLE + FOLLOWING, text("P1") + text("Standard")],
    [
      "a page break behind the title page",
      TITLE + FOLLOWING,
      text("P1") + text("Umbruch") + text("Standard", SOFT),
      text("P1") + text("Umbruch") + text("Standard"),
    ],
    [
      "a page style of its own behind the title page",
      TITLE + FOLLOWING,
      text("P1") + text("P2") + text("Standard", SOFT),
      text("P1") + text("P2") + text("Standard"),
    ],
    [
      "a first page that is already different",
      TITLE.replaceAll("style:header>", "style:header-first>") + FOLLOWING,
      text("P1") + text("Standard", SOFT),
    ],
    [
      "left and right pages in turn",
      TITLE + page("Folge", area("header", "Links"), "Titel"),
      text("P1") + text("Standard", SOFT),
    ],
    [
      "pages without a header and footer",
      page("Titel", "", "Folge") + page("Folge"),
      text("P1") + text("Standard", SOFT),
    ],
    [
      "a comment in a header",
      TITLE + page("Folge", area("header", "<office:annotation><text:p>K</text:p></office:annotation>Kopf")),
      text("P1") + text("Standard", SOFT),
    ],
  ])("leaves %s alone", (_, pages, body, expected = body) => {
    const styles = style("P1", "Titel") + style("P2", "Folge") + BREAK;
    const { content, styles: page } = prepared(pages, body, styles);
    expect(added(page)).toEqual([]);
    expect(content).toContain(expected);
  });

  it("does not multiply a huge header", () => {
    const huge = page("Titel", area("header", "x".repeat(20_000)), "Folge");
    const odt = odtOf(huge + FOLLOWING, (text("P1") + text("Standard", SOFT)).repeat(1_000));
    expect(added(partsOf(prepareOdt(odt)).styles)).toEqual([]);
  });

  it("takes time in proportion to the text", () => {
    const chapters = (n: number) =>
      odtOf(TITLE + FOLLOWING, (text("P1") + text("Standard", SOFT).repeat(100)).repeat(n));
    expect(growth(prepareOdt, chapters, 40)).toBeLessThan(24);
  });

  it("takes time in proportion to the blanks in a tag", () => {
    const blanks = (n: number) =>
      odtOf(
        TITLE + FOLLOWING,
        `<text:p text:style-name="P1"${" ".repeat(n)}>Titel</text:p>${text("Standard", SOFT)}`,
      );
    expect(growth(prepareOdt, blanks, 5_000)).toBeLessThan(24);
  });

  it("takes no longer when thousands of styles never end", () => {
    const open = (n: number) =>
      odtOf(
        TITLE + '<style:master-page style:name="x"><style:header>'.repeat(n) + FOLLOWING,
        (text("P1") + text("Standard", SOFT)).repeat(n),
        '<style:style style:name="P1" style:family="paragraph" style:master-page-name="Titel">'.repeat(n),
      );
    expect(growth(prepareOdt, open, 500)).toBeLessThan(24);
  });
});

describe("a page style without a header or footer", () => {
  it("gets an empty one when another has one, so that it inherits none", () => {
    const { styles } = prepared(
      page("A", area("header", "Kopf")) + page("B").replace("></style:master-page>", "/>"),
      "",
    );
    expect(styles).toContain(
      "<style:header><text:p/></style:header></style:master-page></office:master-styles>",
    );
    expect(styles).not.toContain("<style:footer>");
  });

  // Ohne Angabe geht es für x2t nach einem Umbruch mit „Standard“ weiter; dessen leere Kopfzeile stünde dann da.
  it("does not take over behind a page break in another page style", () => {
    const { styles } = prepared(page("Standard") + page("A", area("header", "Kopf")) + TITLE + FOLLOWING, "");
    expect([...styles.matchAll(/style:next-style-name="([^"]*)"/g)].map(([, name]) => name)).toEqual([
      "Standard",
      "A",
      "Folge",
      "Folge",
    ]);
  });

  // An einer Marke begänne x2t sonst einen neuen Abschnitt, und im Editor stünde dort ein fester Umbruch.
  it("loses the marks where its own pages end, and keeps those between left and right pages", () => {
    const pages =
      page("A", area("header", "Kopf")) +
      page("Links", "", "Rechts") +
      page("Rechts", "", "Links") +
      page("B");
    const styles = style("InA", "A") + style("InLinks", "Links") + BREAK;
    const body = text("InA", SOFT) + text("Umbruch", SOFT) + text("InLinks", SOFT) + text("Standard", SOFT);
    expect(prepared(pages, body, styles).content).toContain(
      text("InA") + text("Umbruch") + text("InLinks", SOFT) + text("Standard", SOFT),
    );
  });

  const section = (top: number, header: number, more = "") =>
    `<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="a"/><w:pgMar w:top="${top}" w:bottom="${top}" w:header="${header}" w:footer="${header}"/>${more}</w:sectPr></w:pPr></w:p>`;
  const roomOf = (...sections: string[]) => {
    const { firstPages, withoutRoom } = withSectionHeaders(
      zipSync({ "word/document.xml": strToU8(sections.join("")) }),
    );
    return { firstPages, withoutRoom };
  };
  const layout = (name: string) =>
    `<style:page-layout style:name="${name}"><style:page-layout-properties fo:margin-top="3cm"/><style:header-style><a/></style:header-style><style:footer-style><a/></style:footer-style></style:page-layout>`;
  const written = (header: string) =>
    zipSync({
      "styles.xml": strToU8(
        `${layout("L1")}${layout("L2")}<style:master-page style:name="Standard" style:page-layout-name="L1">${area("header", "Kopf")}</style:master-page>` +
          `<style:master-page style:name="MasterPage2" style:page-layout-name="L2">${header}</style:master-page><style:master-page style:name="MasterPage3" style:page-layout-name="L1">${area("header", "Kopf")}</style:master-page>`,
      ),
    });
  const EMPTY = '<style:header><text:p text:style-name="P1"><text:span/><text:span/></text:p></style:header>';
  const saved = (header: string, top: number) => {
    const titlePage = header.includes("header-first") ? "<w:titlePg/>" : "";
    const { firstPages, withoutRoom } = roomOf(section(top, 1000, titlePage), section(1200, 1000));
    return partsOf(withoutEmptyFirstPages(written(header), firstPages, withoutRoom)).styles;
  };

  it("has none again after saving, and no room for one", () => {
    const styles = saved(EMPTY, 1000);
    expect(styles).toContain('style:page-layout-name="L2"></style:master-page>');
    expect(styles).toContain(
      `${layout("L1")}<style:page-layout style:name="L2"><style:page-layout-properties fo:margin-top="3cm"/></style:page-layout>`,
    );
  });

  // Zu „erste Seite anders“ schreibt x2t auch eine leere Kopfzeile, wenn nur die Fußzeilen Text haben.
  it("has none after saving when the only section has footers on a different first page", () => {
    const odt = zipSync({
      "styles.xml": strToU8(
        `${layout("L1")}${layout("L2")}<style:master-page style:name="Standard" style:page-layout-name="L1">${area("footer", "Fuss")}</style:master-page>` +
          `<style:master-page style:name="MasterPage2" style:page-layout-name="L2">${area("footer", "Fuss")}${area("header", "")}${area("header-first", "")}${area("footer-first", "Titel")}</style:master-page>`,
      ),
    });
    const { firstPages, withoutRoom } = roomOf(section(1000, 1000, "<w:titlePg/>"));
    const { styles } = partsOf(withoutEmptyFirstPages(odt, firstPages, withoutRoom));
    expect(styles).toContain(
      `style:page-layout-name="L2">${area("footer", "Fuss")}${area("footer-first", "Titel")}</style:master-page>`,
    );
    expect(styles).not.toContain("<style:header-style>");
  });

  it.each([
    ["an empty header that has room", EMPTY, 1200],
    ["a header someone has written in", area("header", "Neu"), 1000],
    ["a header with a picture", "<style:header><text:p><draw:frame/></text:p></style:header>", 1000],
    ["a header on the first page only", `${EMPTY}${area("header-first", "Titel")}`, 1000],
  ])("keeps %s", (_, header, top) => {
    expect(saved(header, top)).toContain(header);
  });

  it("says nothing about a document in which every header has room", () => {
    expect(roomOf(section(1200, 1000), section(1200, 1000)).withoutRoom).toBeUndefined();
  });
});
