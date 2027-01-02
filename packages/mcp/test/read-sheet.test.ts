import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readSheet } from "../src/tools/read";
import { FILE_ID, reading } from "./reading";

const workbook = (rows: string) =>
  zipSync({ "xl/workbook.xml": strToU8('<sheet name="A"/>'), "xl/worksheets/sheet1.xml": strToU8(rows) });
const cell = (reference: string) => `<c r="${reference}"><v>7</v></c>`;
const read = async (rows: string, input: { range?: string; offset?: number } = {}) => {
  const outcome = await readSheet.run(reading("Liste.xlsx", workbook(rows)), {
    id: FILE_ID,
    offset: 0,
    ...input,
  });
  return outcome.ok ? outcome.value.replace("Blatt „A“ (Blätter: „A“)\n\n", "") : outcome.message;
};

describe("read_sheet", () => {
  it("answers cells far apart with the numbers of their rows, without the empty rows between", async () => {
    const rows = `<row r="2">${cell("A2")}</row><row r="1048576">${cell("B1048576")}</row>`;
    expect(await read(rows)).toBe("|  | A | B |\n| --- | --- | --- |\n| 2 | 7 |  |\n| 1048576 |  | 7 |");
    expect(await read(rows, { range: "B3:C1048576" })).toBe(
      "|  | B | C |\n| --- | --- | --- |\n| 1048576 | 7 |  |",
    );
    expect(await read(rows, { range: "A3:B9" })).toBe("Das Blatt ist hier leer.");
  });

  it("writes out only the part it answers of a very wide sheet", async () => {
    const rows = `<row>${cell("XFD1")}</row>`.repeat(20_000);
    const started = performance.now();
    expect(await read(rows, { offset: 40_000 })).toMatch(/Zeichen 40000–\d+ von \d+\. Weiter mit/);
    // Ganz ausgeschrieben wären es fast eine Milliarde Zeichen.
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it("answers no columns beyond the last one of a sheet", async () => {
    expect(await read(`<row>${cell("A1")}</row>`, { range: "XFC1:ZZZZZZZZ1" })).toBe(
      "|  | XFC | XFD |\n| --- | --- | --- |\n| 1 |  |  |",
    );
  });
});
