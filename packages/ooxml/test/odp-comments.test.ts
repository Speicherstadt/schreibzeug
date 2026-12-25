import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdp, repairOdpComments } from "../src";
import { growth } from "./growth";

const NS = ' xmlns:officeooo="http://openoffice.org/2009/office"';
const META = "<dc:creator>Anna &amp; Co</dc:creator><dc:date>2026-01-01T10:00:00</dc:date>";
const comment = (inner: string, tag = "officeooo:annotation", attributes = ' svg:x="5cm" svg:y="3cm"') =>
  `<${tag}${attributes}>${META}${inner}</${tag}>`;
/** So schreibt x2t einen Kommentar. */
const byX2t = (inner: string, x = "113.4pt", y = "68pt") =>
  comment(inner, "office:annotation", ` svg:y="${y}" svg:x="${x}" office:name="comment_0"`);
/** So bekommt x2t ihn zu lesen. */
const forX2t = (inner: string, attributes = ' svg:x="5cm" svg:y="3cm"') =>
  comment(`<text:p>${inner}</text:p>`, "officeooo:annotation", NS + attributes);
const slide = (...parts: string[]) => `<draw:page draw:name="a">${parts.join("")}</draw:page>`;
const odpOf = (content: string) =>
  zipSync({ "content.xml": strToU8(`<office:presentation>${content}</office:presentation>`) });
const contentOf = (odp: Uint8Array) =>
  strFromU8(unzipSync(odp)["content.xml"] ?? new Uint8Array()).replace(
    /^<office:presentation>|<\/office:presentation>$/g,
    "",
  );
const prepared = (content: string) => contentOf(prepareOdp(odpOf(content)));
const repaired = (content: string) => contentOf(repairOdpComments(odpOf(content)));

describe("prepareOdp", () => {
  it.each<[string, string, string]>([
    [
      "paragraphs",
      "<text:p>eins</text:p><text:p/><text:p>drei</text:p>",
      "eins<text:line-break/><text:line-break/>drei",
    ],
    // x2t löst die Maskierung auf und schreibt keine neue.
    [
      "characters with a meaning in XML",
      "<text:p>a &amp; &lt;b&gt;</text:p>",
      "a &amp;amp; &amp;lt;b&amp;gt;",
    ],
    ["characters beyond U+FFFF", "<text:p>gut 😀</text:p>", "gut &amp;#128512;"],
    [
      "spaces, tabs and breaks",
      '<text:p>a<text:s text:c="3"/>b<text:tab/>c<text:line-break/>d</text:p>',
      'a<text:s text:c="3"/>b<text:tab/>c<text:line-break/>d',
    ],
    [
      "formatted text and lists",
      '<text:p><text:span text:style-name="T1">a</text:span> b</text:p><text:list><text:list-item><text:p>c</text:p></text:list-item></text:list>',
      "a b<text:line-break/>c",
    ],
    ["line breaks that only lay out the file", "\n  <text:p>a\n  b</text:p>\n", "a b"],
    ["nothing", "", ""],
  ])("keeps %s", (_, inner, expected) => {
    expect(prepared(slide(comment(inner)))).toBe(slide(forX2t(expected)));
    // `office:annotation` ist in OpenDocument der eigentliche Name.
    expect(prepared(slide(comment(inner, "office:annotation")))).toBe(slide(forX2t(expected)));
  });

  it("declares the namespace once", () => {
    expect(prepared(slide(comment("<text:p>a</text:p>", undefined, `${NS} svg:x="5cm" svg:y="3cm"`)))).toBe(
      slide(forX2t("a")),
    );
  });

  it("puts the comments of a file saved before in their place and keeps their breaks", () => {
    expect(prepared(slide(byX2t("<text:p>eins\nzwei\tdrei</text:p>")))).toBe(
      slide(forX2t("eins<text:line-break/>zwei<text:tab/>drei", ' svg:x="141.75pt" svg:y="85pt"')),
    );
  });

  // Hat LibreOffice die Datei danach gespeichert, ist nicht mehr zu sehen, ob die Stelle stimmt.
  it.each([
    ' svg:x="4cm" svg:y="2.4cm"',
    ' svg:y="68pt" svg:x="113.4pt"',
    ' svg:x="113.4pt" svg:y="68pt" office:name="comment_0"',
    ' svg:y="68pt" svg:x="113.4pt" office:name="Anmerkung"',
  ])("leaves a comment where it is when another program may have placed it: %s", (attributes) => {
    expect(prepared(slide(comment("<text:p>a</text:p>", "office:annotation", attributes)))).toBe(
      slide(forX2t("a", attributes)),
    );
  });

  // x2t setzt ihn sonst auf die nächste Folie.
  it("puts a comment on the notes page on its slide", () => {
    const notes = `<presentation:notes><draw:frame/>${comment("<text:p>a</text:p>")}</presentation:notes>`;
    expect(prepared(slide(notes) + slide())).toBe(
      slide("<presentation:notes><draw:frame/></presentation:notes>", forX2t("a")) + slide(),
    );
  });

  it.each<[string, string]>([
    ["no comment", slide("<text:p>officeooo:annotation</text:p>")],
    [
      "a comment in the text of a shape",
      slide(`<draw:frame><draw:text-box><text:p>${comment("")}</text:p></draw:text-box></draw:frame>`),
    ],
    ["a comment in a comment", slide(comment(comment("")))],
    ["tags that do not match", slide(`</draw:g>${comment("")}`)],
    ["comments and CDATA in the XML", slide(comment("<text:p><![CDATA[</text:p>]]></text:p>"))],
  ])("returns the same bytes with %s", (_, content) => {
    const odp = odpOf(content);
    expect(prepareOdp(odp)).toBe(odp);
  });

  it("leaves a file it cannot read to the converter", () => {
    const broken = strToU8("kein Archiv");
    expect(prepareOdp(broken)).toBe(broken);
    expect(repairOdpComments(broken)).toBe(broken);
  });
});

describe("repairOdpComments", () => {
  it("writes comments as LibreOffice does, in their place", () => {
    expect(repaired(slide(byX2t("<text:p>eins\nzwei &amp; drei</text:p>", "-22.6pt", "0pt")))).toBe(
      slide(
        comment(
          "<text:p>eins<text:line-break/>zwei &amp; drei</text:p>",
          undefined,
          `${NS} svg:x="-28.25pt" svg:y="0pt"`,
        ),
      ),
    );
  });

  // Speichern und Öffnen im Wechsel verschiebt nichts mehr: x2t liest Achtelpunkt und schreibt Zehntel davon.
  it("comes back to the same place", () => {
    const places = Array.from({ length: 200 }, (_, at) => `${at * 7}`);
    for (const eighths of places) {
      const x = /svg:x="([\d.]+)pt"/.exec(repaired(slide(byX2t("", `${Number(eighths) / 10}pt`))))?.[1];
      expect(Number(x) * 8).toBe(Number(eighths));
    }
  });

  it("returns the same bytes without a comment", () => {
    const odp = odpOf(slide("<text:p>a\nb</text:p>"));
    expect(repairOdpComments(odp)).toBe(odp);
  });
});

/* Die Datei kann von Fremden kommen und läuft im Hauptthread der Seite. */
describe("takes time in proportion to the file", () => {
  it("with many blanks in the tag of a comment", () => {
    const blanks = (n: number) => odpOf(slide(comment("", undefined, " ".repeat(n))));
    expect(growth(prepareOdp, blanks, 5_000)).toBeLessThan(24);
  });

  it.each<[string, string]>([
    ["many comments", comment(`<text:p>a &amp; 😀${"<text:tab/>".repeat(20)}</text:p>`)],
    ["comments from x2t that never end", byX2t("").replace("</office:annotation>", "")],
    ["many comments on notes pages", `<presentation:notes>${comment("")}</presentation:notes>`],
    ["authors that never end", "<officeooo:annotation><dc:creator>"],
  ])("with %s", (_, part) => {
    expect(growth(prepareOdp, (n) => odpOf(slide(part.repeat(n))), 500)).toBeLessThan(24);
    expect(growth(repairOdpComments, (n) => odpOf(slide(part.repeat(n))), 500)).toBeLessThan(24);
  });
});
