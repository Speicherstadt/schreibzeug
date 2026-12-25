import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairComments } from "../src";
import { fillControlsBeforeComments } from "../src/empty-controls";

/*
 * Die Reparatur läuft bei jedem Speichern im Hauptthread der Seite, auch für Dateien von Fremden. Die Zeiten
 * stehen im Verhältnis zur kleinen Eingabe: Das Achtfache dauert linear achtmal so lang, quadratisch 64-mal.
 */
const CONTENT = "<w:sdt><w:sdtPr></w:sdtPr><w:sdtContent>";
const CLOSING = "</w:sdtContent></w:sdt>";
const EMPTY = `${CONTENT}<w:p></w:p>${CLOSING}`;
const MARK = '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>';
const MARKER = "<w:r><w:t>\u200b</w:t></w:r>";

const fastest = (xml: string): number =>
  Math.min(
    ...Array.from({ length: 3 }, () => {
      const start = performance.now();
      fillControlsBeforeComments(xml);
      return performance.now() - start;
    }),
  );
/** Wievielmal so lang die achtfache Eingabe dauert. */
const growth = (make: (n: number) => string, n: number): number => {
  fastest(make(n));
  return fastest(make(8 * n)) / Math.max(fastest(make(n)), 1);
};

describe("fillControlsBeforeComments with a large part", () => {
  it.each<[string, number, (n: number) => string]>([
    ["starts of text without an end", 2_000, (n) => CONTENT + "<w:t ".repeat(n) + CLOSING],
    [
      "empty controls before comments, with much text",
      100,
      (n) =>
        `${EMPTY}<w:p>${MARK}</w:p>`.repeat(n) +
        `<w:p><w:r><w:t>${"a".repeat(1_000_000)}</w:t></w:r></w:p>`.repeat(n / 100),
    ],
    [
      "contents after the same long properties",
      1_000,
      (n) => `<w:sdt><w:sdtPr>${"a".repeat(100 * n)}</w:sdtPr>${"<w:sdtContent>".repeat(n)}`,
    ],
    [
      "controls in each other, each with a comment",
      50,
      (n) => `${CONTENT}${MARK}`.repeat(n) + "a".repeat(100 * n) + CLOSING.repeat(n),
    ],
    [
      "contents in each other without anything else",
      1_500,
      (n) => "<w:sdtContent><w:commentRangeEnd".repeat(n) + "</w:sdtContent>".repeat(n),
    ],
    ["ends of the same properties", 3_000, (n) => `<w:sdt><w:sdtPr>${"</w:sdtPr>".repeat(n)}<w:sdtContent>`],
  ])("takes linear time for %s", { timeout: 120_000 }, (_, n, make) => {
    expect(growth(make, n)).toBeLessThan(30);
  });

  // Rot war das nur in V8 (Chrome, Node): Bun und Safari sparen beim letzten Aufruf den Stapel.
  it("repairs a file whose control holds many others after the comment", () => {
    const docx = repairComments(
      zipSync({
        "word/document.xml": strToU8(`${CONTENT}<w:p>${MARK}</w:p>${EMPTY.repeat(50_000)}${CLOSING}`),
        "word/header1.xml": strToU8(`<w:p>${MARK}</w:p>`),
        "word/comments.xml": strToU8("<w:comments/>"),
      }),
    );
    const parts = unzipSync(docx);
    const read = (name: string) => strFromU8(parts[name] ?? new Uint8Array());
    // Die Beziehung der Kopfzeile (#441) fehlte sonst auch.
    expect(read("word/_rels/header1.xml.rels")).toContain('Target="comments.xml"');
    expect(read("word/document.xml")).toContain(`<w:p>${MARKER}${MARK}`);
  });

  it("finds the place for the text behind a long start of the paragraph", () => {
    const bookmarks = '<w:bookmarkStart w:id="1" w:name="a"/><w:bookmarkEnd w:id="1"/>'.repeat(200_000);
    expect(fillControlsBeforeComments(`${CONTENT}<w:p>${bookmarks}${MARK}</w:p>${CLOSING}`)).toBe(
      `${CONTENT}<w:p>${bookmarks}${MARKER}${MARK}</w:p>${CLOSING}`,
    );
  });

  // Auch das lief nur in V8 über.
  it("fills a control whose paragraph has very long properties", () => {
    const properties = `<w:pPr><w:rPr><w:lang w:val="${"a".repeat(12_000_000)}"/></w:rPr></w:pPr>`;
    const xml = (inside: string) => `${CONTENT}<w:p>${properties}${inside}</w:p>${CLOSING}<w:p>${MARK}</w:p>`;
    expect(fillControlsBeforeComments(xml("")) === xml(MARKER)).toBe(true);
  });
});
