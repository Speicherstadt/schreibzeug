import { describe, expect, it } from "vitest";
import * as markdown from "../src/markdown";
import { cellsMarkdown, pageOf } from "../src/markdown";
import { pagesWanted } from "../src/pdf-text";

/** Kurze Texte antwortet pageOf ganz. */
const blocksMarkdown = (...input: Parameters<typeof markdown.blocksMarkdown>) =>
  pageOf(markdown.blocksMarkdown(...input));
const tableMarkdown = (rows: string[][]) => pageOf(markdown.tableMarkdown(rows));

describe("blocksMarkdown", () => {
  it("writes headings, lists, paragraphs and tables, without empty paragraphs", () => {
    expect(
      blocksMarkdown([
        { type: "paragraph", text: "Angebot", heading: 1 },
        { type: "paragraph", text: "" },
        { type: "paragraph", text: "Eins", list: 0 },
        { type: "paragraph", text: "Unter", list: 1 },
        { type: "paragraph", text: "Danach" },
        { type: "table", rows: [["A", "B|C"], ["zwei\nZeilen"]] },
      ]),
    ).toBe("# Angebot\n\n- Eins\n  - Unter\n\nDanach\n\n| A | B\\|C |\n| --- | --- |\n| zwei<br>Zeilen |  |");
  });

  it("leaves out empty headings and list items", () => {
    expect(
      blocksMarkdown([
        { type: "paragraph", text: "", heading: 1 },
        { type: "paragraph", text: "Text" },
        { type: "paragraph", text: " ", list: 0 },
      ]),
    ).toBe("Text");
  });

  it("indents a list at most as deep as Word's lists go, by eight levels", () => {
    const item = (list: number) => blocksMarkdown([{ type: "paragraph", text: "Tief", list }]);
    expect(item(8)).toBe(`${"  ".repeat(8)}- Tief`);
    expect(item(1_000)).toBe(item(8));
    expect(item(-1)).toBe("- Tief");
  });

  it("caps headings at six levels", () => {
    expect(tableMarkdown([[]])).toBe("|  |\n| --- |");
    expect(blocksMarkdown([{ type: "paragraph", text: "Tief", heading: 9 }])).toBe("###### Tief");
  });
});

describe("pageOf", () => {
  it("answers a short text whole and a long one in parts, cut at a line", () => {
    expect(pageOf("kurz")).toBe("kurz");
    const text = "abcdefghi\n".repeat(10);
    const first = pageOf(text, 0, 25);
    expect(first).toBe("abcdefghi\nabcdefghi\n\n\n[Zeichen 0–20 von 100. Weiter mit offset=20.]");
    expect(pageOf(text, 90, 25)).toBe("abcdefghi\n\n\n[Zeichen 90–100 von 100, Ende.]");
  });

  it("takes the line break along that comes right after the last character of a part", () => {
    const first = pageOf("abcdefghi\n".repeat(10), 0, 29);
    expect(first).toBe(`${"abcdefghi\n".repeat(3)}\n\n[Zeichen 0–30 von 100. Weiter mit offset=30.]`);
  });

  it("writes out only the part of a table it answers", () => {
    const wide = { column: 16_383, text: "x" };
    const rows = Array.from({ length: 100_000 }, () => [wide]);
    const started = performance.now();
    const table = cellsMarkdown([[], ...rows], 16_384);
    // Je Zeile ein Strich, drei Zeichen für jede leere Zelle, " x |" und der Umbruch; unter dem Kopf " --- |" je Spalte.
    const line = 1 + 3 * 16_383 + 4 + 1;
    const total = 1 + 3 * 16_384 + (2 + 6 * 16_384) + 100_000 * line;
    const last = pageOf(table, total - 10, 20);
    expect(last).toBe(`  |  | x |\n\n[Zeichen ${total - 10}–${total} von ${total}, Ende.]`);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("answers the same parts of a table as of its whole text", () => {
    const rows = [["a", "b|c"], [], ["", "", "", "d"], ["zwei\nZeilen"]];
    const pieces = markdown.tableMarkdown(rows);
    const text = pageOf(pieces);
    for (let offset = 0; offset <= text.length + 1; offset += 1)
      for (const limit of [1, 2, 5, 17, 40])
        expect(pageOf(pieces, offset, limit)).toBe(pageOf(text, offset, limit));
  });
});

describe("pagesWanted", () => {
  it("reads single pages, ranges and lists", () => {
    const wanted = pagesWanted("2, 4-5");
    expect([1, 2, 3, 4, 5, 6].filter((page) => wanted?.(page))).toEqual([2, 4, 5]);
    expect(pagesWanted(undefined)?.(99)).toBe(true);
    expect(pagesWanted("eins")).toBeNull();
  });
});
