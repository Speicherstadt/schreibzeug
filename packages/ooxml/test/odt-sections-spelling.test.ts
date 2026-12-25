import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdt } from "../src";

/*
 * Für XML und x2t ist das jeweils dieselbe Datei. Läse die Suche nach Seitenanfängen sie anders, würden Abschnitte
 * getrennt, an denen x2t beim Speichern abbricht oder die Engine beim Tippen.
 */
const start = (at: string) =>
  `<style:style style:name="s${at}" style:family="paragraph" style:master-page-name="${at}"/>`;
const both = start("A") + start("B");
const inTurn = '<text:p text:style-name="sA"/><text:p text:style-name="sB"/>';
const COMMENT = "<office:annotation><text:p>K</text:p></office:annotation>";
const utf16 = (xml: string) =>
  new Uint8Array(
    new Uint16Array([...`\ufeff<?xml version="1.0" encoding="UTF-16"?>${xml}`].map((c) => c.charCodeAt(0)))
      .buffer,
  );
const isSeparated = (header: string, content: Uint8Array) => {
  const pages = ["A", "B"].map(
    (name) =>
      `<style:master-page style:name="${name}" style:page-layout-name="G"><style:header><text:p>${header}</text:p></style:header></style:master-page>`,
  );
  const styles = `<office:automatic-styles><style:page-layout style:name="G"><a/></style:page-layout></office:automatic-styles><office:master-styles>${pages.join("")}</office:master-styles>`;
  const odt = zipSync({ "styles.xml": strToU8(styles), "content.xml": content });
  return strFromU8(unzipSync(prepareOdt(odt))["styles.xml"] ?? new Uint8Array()).includes('"kopie');
};
const decoy = (attributes: string) => (xml: string) =>
  strToU8(xml.replaceAll("<style:style", `<style:style style:display-name="${attributes}"`));
const ways: [string, (xml: string) => Uint8Array][] = [
  ["UTF-16", (xml) => utf16(`<a>${xml}</a>`)],
  ["a page style inside another value", decoy(" style:master-page-name=''")],
  ["a name inside another value", decoy(" style:name='x'")],
  [
    "a line break for the space in the name",
    (xml) =>
      strToU8(
        xml
          .replace(/style:name="s(.)"/g, 'style:name="s $1"')
          .replace(/text:style-name="s(.)"/g, 'text:style-name="s\n$1"'),
      ),
  ],
  [
    "the used styles inside another value",
    (xml) =>
      strToU8(
        `${xml.replace("<text:p", `<text:p text:id=" text:style-name='"/><text:p`)}<text:p text:id="'"/>`,
      ),
  ],
];
describe("content.xml in another way", () => {
  it.each(ways)("limits sections: %s", (_, way) => {
    expect(isSeparated("k".repeat(1_000), way(both + inTurn.repeat(2_000)))).toBe(false);
  });
  it.each(ways)("does not repeat a comment: %s", (_, way) => {
    expect(isSeparated(COMMENT, way(both + inTurn + inTurn))).toBe(false);
  });
  // Bei so langen Tags meldet JavaScriptCore (Safari, Bun) „kein Treffer“ statt eines Fehlers, und alles dahinter fehlte.
  it.each([
    ["a paragraph", (xml: string, gap: string) => xml.replace("<text:p", `<text:p${gap}/><text:p`)],
    ["a style", (xml: string, gap: string) => xml.replace("<style:style", `<style:style${gap}`)],
  ])("limits sections behind a huge gap in %s", (_, withGap) => {
    const content = withGap(both + inTurn.repeat(2_000), " ".repeat(2_000_000));
    expect(isSeparated("k".repeat(1_000), strToU8(content))).toBe(false);
  });

  it("still separates ordinary files", () => {
    expect(isSeparated("Kopf", strToU8(both + inTurn + inTurn))).toBe(true);
  });
});
