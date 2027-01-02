import { describe, expect, it } from "vitest";
import { blocksOf, type DocxBlock } from "../src";
import { growth } from "./growth";

/*
 * Viele Textfelder in einer Word-Datei. In eigener Datei, weil der Spitzenwert des Speichers für den ganzen Prozess
 * gilt und frühere Tests ihn schon angehoben hätten.
 */
const OPEN = "<w:txbxContent>";
const CLOSE = "</w:txbxContent>";
const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const megabytes = () => process.resourceUsage().maxRSS / 1024;

describe("many text boxes", () => {
  it("need little memory, also without an end", { timeout: 60_000 }, () => {
    const xml = OPEN.repeat(2_000_000);
    const before = megabytes();
    expect(blocksOf(xml)).toEqual([]);
    // Mit eigenem Zustand für jedes offene Textfeld waren es rund 1.000 MB.
    expect(megabytes() - before).toBeLessThan(400);
  });

  it.each<[string, (n: number) => string]>([
    ["without an end", (n) => OPEN.repeat(n)],
    ["one after the other", (n) => `<w:p>${`${OPEN}${paragraph("a")}${CLOSE}`.repeat(n)}</w:p>`],
    ["in each other", (n) => `<w:p>${OPEN}`.repeat(n) + `${CLOSE}</w:p>`.repeat(n)],
    ["in tables in each other", (n) => `<w:tbl><w:tr><w:tc>${OPEN}`.repeat(n)],
    ["with fields without an end", (n) => `${OPEN}<w:fldChar w:fldCharType="begin"/>`.repeat(n)],
  ])("take linear time %s", { timeout: 120_000 }, (_, make) => {
    expect(growth(blocksOf, make, 1_000)).toBeLessThan(30);
  });

  it("keep their text however deep they are in each other, and what follows them", () => {
    const depth = 150;
    const nested = Array.from({ length: depth }, (_, at) => `<w:p>${OPEN}${paragraph(String(at + 1))}`);
    const blocks = blocksOf(`${nested.join("")}${`${CLOSE}</w:p>`.repeat(depth)}${paragraph("danach")}`);
    const texts = blocks.flatMap((block) => (block.type === "paragraph" && block.text ? [block] : []));
    expect(texts.map(({ text }) => text)).toEqual([
      ...Array.from({ length: depth }, (_, at) => String(at + 1)),
      "danach",
    ]);
    const boxOf = (text: string) =>
      (texts.find((block) => block.text === text) as DocxBlock & { box?: number })?.box;
    // Ab dem hundertsten zählt alles zu diesem.
    expect(["1", "99", "100", "101", "150", "danach"].map(boxOf)).toEqual([1, 99, 100, 100, 100, undefined]);
  });

  it("keep the text that goes on after them in the same paragraph, however deep", () => {
    const depth = 102;
    const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
    const levels = Array.from({ length: depth }, (_, at) => at + 1);
    const before = levels.map((level) => `<w:p>${run(`vor ${level}`)}${OPEN}`);
    const after = levels.toReversed().map((level) => `${CLOSE}${run(`nach ${level}`)}</w:p>`);
    const text = blocksOf([...before, paragraph("innen"), ...after].join(""))
      .map((block) => (block.type === "paragraph" ? block.text : ""))
      .join("|");
    const missing = levels.flatMap((level) =>
      [`vor ${level}`, `nach ${level}`].filter((words) => !new RegExp(`${words}(?!\\d)`).test(text)),
    );
    expect(missing).toEqual([]);
    expect(text).toContain("innen");
  });

  it("do not split the paragraph around an empty one, however deep", () => {
    const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
    const around = `<w:p>${run("vor")}${OPEN}${CLOSE}${run("nach")}</w:p>`;
    expect(blocksOf(`${OPEN.repeat(100)}${around}${CLOSE.repeat(100)}`)).toEqual([
      { type: "paragraph", text: "vornach", box: 100 },
    ]);
  });
});
