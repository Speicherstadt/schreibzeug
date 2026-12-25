import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairOdtComments } from "../src";
import { growth } from "./growth";

/*
 * Die Reparatur läuft bei jedem Speichern im Hauptthread der Seite, auch für Dateien von Fremden. Sie muss mit
 * der Eingabe linear wachsen.
 */
const pack = (styles: string) =>
  zipSync({
    "content.xml": strToU8('<style:style style:name="P1" style:master-page-name="MasterPage2"/>'),
    "styles.xml": strToU8(styles),
  });
const page = (name: string, header: string) =>
  `<style:master-page style:name="${name}"><style:header><text:p>${header}</text:p></style:header></style:master-page>`;
const pages = (first: string, second: string) => page("Standard", first) + page("MasterPage2", second);
const start = (id: number) =>
  `<office:annotation office:name="comment_${id}"><text:p>S</text:p></office:annotation>`;
const end = (id: number) => `<office:annotation-end office:name="comment_${id}"/>`;
const WORD = "<text:span>E</text:span>";
const each = (n: number, make: (id: number) => string) =>
  Array.from({ length: n }, (_, id) => make(id)).join("");

describe("repairOdtComments with many or damaged comments", () => {
  it.each<[string, (n: number) => string]>([
    [
      "many comments in a header",
      (n) =>
        pages(
          each(n, (id) => start(id) + WORD + end(id)),
          each(n, (id) => WORD + end(id)),
        ),
    ],
    [
      "many comments without an end in a header",
      (n) =>
        pages(
          each(n, (id) => WORD + start(id)),
          each(n, () => WORD),
        ),
    ],
  ])("takes linear time for %s", { timeout: 120_000 }, (_, make) => {
    expect(growth(repairOdtComments, (n) => pack(make(n)), 1_600)).toBeLessThan(30);
  });

  // x2t schreibt einen Kommentar ohne Daten so: leer, oder um den Rest des Absatzes herum.
  it.each([
    ["is empty", `<text:span><office:annotation office:name="comment_0"/>${WORD}</text:span>${end(0)}`],
    [
      "holds the rest of the paragraph",
      `<office:annotation office:name="comment_0">${WORD}${end(0)}${start(1)}${WORD}${end(1)}</office:annotation>`,
    ],
  ])("leaves the XML whole when a comment %s", (_, header) => {
    const styles = pages(header + start(2) + WORD + end(2), WORD + end(0) + WORD + end(1) + WORD + end(2));
    const repaired = strFromU8(unzipSync(repairOdtComments(pack(styles)))["styles.xml"] ?? new Uint8Array());
    const open: string[] = [];
    for (const [, close, name, empty] of repaired.matchAll(/<(\/?)([\w:-]+)[^>]*?(\/?)>/g)) {
      if (close) expect(open.pop()).toBe(name);
      else if (!empty) open.push(name ?? "");
    }
    expect(open).toEqual([]);
    expect(repaired.split(WORD)).toHaveLength(styles.split(WORD).length);
  });
});
