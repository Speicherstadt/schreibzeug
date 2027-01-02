import { strFromU8 } from "fflate";
import { closedMatches } from "./closed-matches";
import { boundedUnzip, tooLarge } from "./unzip";
import { SHEET_LIMITS } from "./xlsx";

/*
 * The values of a workbook's sheets as text, the way the sheet shows them in German: what a mail
 * merge takes its recipients from, and what the MCP server reads out. SpreadsheetML (ECMA-376 Part 1, 18): the sheet's cells
 * (18.3.1.4) hold numbers, shared strings (18.4), inline strings, booleans or cached formula
 * results; a number with a date format (18.8.30, built-in ids 14–22) is a date, counted in days
 * from 30 December 1899.
 */

const unescapeXml = (text: string): string =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&");

/** The text of a string item: its <t> elements, runs included, phonetic hints (<rPh>) left out. */
const textOf = (xml: string): string =>
  closedMatches(
    xml.replace(/<rPh\b[\s\S]*?(?:<\/rPh>|$)/g, ""),
    /<t(?:\s[^<>]*)?>([\s\S]*?)(<\/t>|$)|<t\s*\/>/g,
  )
    .map((match) => unescapeXml(match[1] ?? ""))
    .join("");

const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

const BUILT_IN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** Whether a number format shows a date: d or y outside quotes and brackets ([Red], [$-407]). */
const isDateFormat = (code: string): boolean =>
  /[dy]/i.test(code.replace(/"[^"]*"|\[[^\]]*(?:\]|$)|\\./g, ""));

/** Which cell styles (by index in cellXfs) show their number as a date. */
const dateStyles = (styles: string): boolean[] => {
  const custom = new Map(
    [...styles.matchAll(/<numFmt\b[^<>]*>/g)].map(([tag]) => [
      Number(attribute(tag, "numFmtId")),
      isDateFormat(unescapeXml(attribute(tag, "formatCode") ?? "")),
    ]),
  );
  const cellXfs = closedMatches(styles, /<cellXfs\b[\s\S]*?(<\/cellXfs>|$)/g)[0]?.[0] ?? "";
  return [...cellXfs.matchAll(/<xf\b[^<>]*>/g)].map(([tag]) => {
    const id = Number(attribute(tag, "numFmtId") ?? 0);
    return BUILT_IN_DATES.has(id) || custom.get(id) === true;
  });
};

const germanNumber = (value: number): string => String(value).replace(".", ",");

/** Days since 30 December 1899 (Excel's 1900 date system with its leap-year gap) → "23.10.2026". */
const germanDate = (serial: number): string => {
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
  const pad = (number: number) => String(number).padStart(2, "0");
  return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
};

/** "AB12" → 27 (columns from 0). */
const columnOf = (reference: string): number =>
  [...(/^[A-Z]+/.exec(reference)?.[0] ?? "A")].reduce(
    (sum, letter) => sum * 26 + letter.charCodeAt(0) - 64,
    0,
  ) - 1;

const partPath = (target: string): string => (target.startsWith("/") ? target.slice(1) : `xl/${target}`);

/** Eine Zelle mit Inhalt: ihre Spalte ab 0 und ihr Wert als Text. */
export type SheetCell = { column: number; text: string };
/** Eine Zeile mit Inhalt: ihre Nummer ab 1 und ihre Zellen von links nach rechts. */
export type SheetRow = { number: number; cells: SheetCell[] };

const isInside = (index: number, count: number) => Number.isInteger(index) && index >= 0 && index < count;

/** Nur Leerraum zeigt das Blatt als leere Zelle. Einmal je Text geprüft, denn viele Zellen können denselben haben. */
const shownText = (text: string): string => (text.trim() === "" ? "" : text);

/** Der Text einer Zelle, so wie das Blatt ihn zeigt. */
const cellText = (attributes: string, content: string, shared: string[], dates: boolean[]): string => {
  const type = attribute(attributes, "t") ?? "n";
  if (type === "inlineStr") return shownText(textOf(content));
  const value = unescapeXml(closedMatches(content, /<v>([\s\S]*?)(<\/v>|$)/g)[0]?.[1] ?? "");
  if (type === "s") return shared[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "WAHR" : "FALSCH";
  if (type !== "n" || value === "") return shownText(value);
  return dates[Number(attribute(attributes, "s") ?? 0)]
    ? germanDate(Number(value))
    : germanNumber(Number(value));
};

/** Die Zellen einer Zeile ohne leere am Ende; nennt die Datei eine Spalte mehrmals, gilt die letzte. */
const cellsOf = (row: string, shared: string[], dates: boolean[]): SheetCell[] => {
  const texts = new Map(
    closedMatches(row, /<c\b([^<>]*?)(?:\/>|>([\s\S]*?)(<\/c>|$))/g)
      .map(([, attributes = "", content = ""]) => ({ attributes, content }))
      .map(({ attributes, content }) => [
        columnOf(attribute(attributes, "r") ?? ""),
        cellText(attributes, content, shared, dates),
      ]),
  );
  const cells = [...texts]
    .map(([column, text]) => ({ column, text }))
    .filter(({ column }) => isInside(column, SHEET_LIMITS.columns))
    .sort((a, b) => a.column - b.column);
  return cells.slice(0, cells.findLastIndex(({ text }) => text !== "") + 1);
};

type RowXml = { index: number; content: string };

/** Die Zeilen in der Reihenfolge der Datei. Ohne Nummer folgt eine auf die unterste bisher. */
const rowsIn = (sheet: string): RowXml[] =>
  // An empty row may be written as <row …/> (a row with only a height, say); it holds no cells.
  closedMatches(sheet, /<row\b([^<>]*?)(?:\/>|>([\s\S]*?)(<\/row>|$))/g).reduce<{
    rows: RowXml[];
    lowest: number;
  }>(
    ({ rows, lowest }, [, attributes = "", content = ""]) => {
      const index = Number(attribute(attributes, "r") ?? lowest + 2) - 1;
      if (!isInside(index, SHEET_LIMITS.rows)) return { rows, lowest };
      rows.push({ index, content });
      return { rows, lowest: Math.max(lowest, index) };
    },
    { rows: [], lowest: -1 },
  ).rows;

/**
 * Die Zeilen eines Blatts, in denen etwas steht. Die Lücken bleiben Lücken: Eine einzige Zelle darf ganz unten oder
 * ganz rechts stehen, und aufgefüllt bräuchte das Blatt viele Gigabyte.
 */
const sheetRows = (sheet: string, shared: string[], dates: boolean[]): SheetRow[] => {
  // Nennt die Datei eine Zeile mehrmals, gilt die letzte.
  const rows = new Map(rowsIn(sheet).map(({ index, content }) => [index, cellsOf(content, shared, dates)]));
  return [...rows]
    .filter(([, cells]) => cells.length > 0)
    .sort(([a], [b]) => a - b)
    .map(([index, cells]) => ({ number: index + 1, cells }));
};

/** One sheet of a workbook: its name and its rows that hold something, with the values as text. */
export type SheetRows = { name: string; rows: SheetRow[] };

/** Every sheet of a workbook, in the order of its tabs, with its values as text. */
export const xlsxSheets = (xlsx: Uint8Array): SheetRows[] => {
  const files = boundedUnzip(xlsx);
  const part = (path: string) => (files[path] ? strFromU8(files[path]) : "");
  // Zwei Beziehungen mit derselben Id: Es gilt die erste.
  const targets = new Map(
    [...part("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^<>]*>/g)]
      .toReversed()
      .map(([tag]) => [attribute(tag, "Id"), attribute(tag, "Target")]),
  );
  const shared = closedMatches(part("xl/sharedStrings.xml"), /<si>([\s\S]*?)(<\/si>|$)/g).map((match) =>
    shownText(textOf(match[1] ?? "")),
  );
  const dates = dateStyles(part("xl/styles.xml"));
  const sheets = [...part("xl/workbook.xml").matchAll(/<sheet\b[^<>]*>/g)].map(([tag], index) => ({
    name: unescapeXml(attribute(tag, "name") ?? `Tabelle${index + 1}`),
    path: partPath(targets.get(attribute(tag, "r:id")) ?? `worksheets/sheet${index + 1}.xml`),
  }));
  // Jeden Teil nur einmal lesen, auch wenn ihn viele Blätter nennen.
  const rows = new Map(
    [...new Set(sheets.map(({ path }) => path))].map((path) => [path, sheetRows(part(path), shared, dates)]),
  );
  return sheets.map(({ name, path }) => ({ name, rows: rows.get(path) ?? [] }));
};

/** So viele leere Zellen füllt `xlsxRows` höchstens auf; mehr hat keine Liste von Empfängern. */
const MAX_FILLED = 20_000_000;
const NO_CELLS: string[] = [];

/**
 * The first sheet's values, row by row, as text: what a mail merge takes its recipients from. Every row from the
 * first on, an empty one as [], and every cell up to a row's last one, an empty one as "".
 */
export const xlsxRows = (xlsx: Uint8Array): string[][] => {
  const rows = xlsxSheets(xlsx)[0]?.rows ?? [];
  const filled = rows.reduce((sum, { cells }) => sum + (cells.at(-1)?.column ?? 0), 0);
  if (filled > MAX_FILLED) throw tooLarge();
  const values = new Map(
    rows.map(({ number, cells }) => {
      const texts = new Map(cells.map(({ column, text }) => [column, text]));
      const width = (cells.at(-1)?.column ?? -1) + 1;
      return [number, Array.from({ length: width }, (_, column) => texts.get(column) ?? "")];
    }),
  );
  return Array.from({ length: rows.at(-1)?.number ?? 0 }, (_, index) => values.get(index + 1) ?? NO_CELLS);
};
