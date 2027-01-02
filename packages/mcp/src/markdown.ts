import type { DocxBlock } from "@schreibzeug/ooxml";

/**
 * Ein Stück eines langen Textes, oder eines, das sich wiederholt. Eine Tabelle kann aufgefüllt viele Gigabyte lang sein;
 * ausgeschrieben wird nur der Abschnitt, den `pageOf` antwortet.
 */
export type Piece = string | { repeated: string; times: number };

/** Eine Zelle mit Inhalt und ihre Spalte ab 0. */
export type Cell = { column: number; text: string };

/** A table cell as Markdown: pipes escaped, line breaks as <br>. */
const cellText = (text: string): string => text.replace(/\|/g, "\\|").replace(/\n/g, "<br>").trim();

const gap = (times: number): Piece => ({ repeated: "  |", times });

/** Rows as a Markdown table `width` columns wide, each with its cells from left to right; the first is the header. */
export const cellsMarkdown = (rows: Cell[][], width: number): Piece[] => {
  // Viele Zellen können denselben langen Text haben.
  const known = new Map<string, string>();
  const textOf = (text: string): string => {
    const shown = known.get(text) ?? cellText(text);
    known.set(text, shown);
    return shown;
  };
  const line = (cells: Cell[]): Piece[] => [
    "|",
    ...cells.flatMap(({ column, text }, index) => [
      gap(column - (cells[index - 1]?.column ?? -1) - 1),
      ` ${textOf(text)} |`,
    ]),
    gap(width - (cells.at(-1)?.column ?? -1) - 1),
  ];
  const [header = [], ...body] = rows;
  return [
    ...line(header),
    "\n|",
    { repeated: " --- |", times: width },
    ...body.flatMap((cells) => ["\n", ...line(cells)]),
  ];
};

/** Rows as a Markdown table; the first row is the header. */
export const tableMarkdown = (rows: string[][]): Piece[] =>
  cellsMarkdown(
    rows.map((row) => row.map((text, column) => ({ column, text }))),
    rows.reduce((width, row) => Math.max(width, row.length), 1),
  );

/** Die tiefste Ebene einer Liste: Word kennt neun (https://learn.microsoft.com/office/vba/api/word.listlevels), hier ab 0. */
const DEEPEST_LEVEL = 8;

/** A Word document's blocks as Markdown: headings, list items, paragraphs and tables. */
export const blocksMarkdown = (blocks: DocxBlock[]): Piece[] =>
  blocks
    // Empty paragraphs, headings and list items are spacing, not content.
    .filter((block) => block.type === "table" || block.text.trim() !== "")
    .map((block): Piece[] => {
      if (block.type === "table") return tableMarkdown(block.rows);
      if (block.heading !== undefined) return [`${"#".repeat(Math.min(block.heading, 6))} ${block.text}`];
      if (block.list === undefined) return [block.text];
      return [`${"  ".repeat(Math.min(Math.max(block.list, 0), DEEPEST_LEVEL))}- ${block.text}`];
    })
    .flatMap((part, index, parts) => {
      if (index === 0) return part;
      // A list stays together.
      const isTogether = [part, parts[index - 1] ?? []].every(([first]) => /^\s*- /.test(String(first)));
      return [isTogether ? "\n" : "\n\n", ...part];
    });

/** How many characters a reading tool answers at most, so a document does not fill the conversation. */
export const PAGE_CHARACTERS = 20_000;

const lengthOf = (piece: Piece): number =>
  typeof piece === "string" ? piece.length : piece.repeated.length * piece.times;

/** Die Zeichen eines Stücks von `from` bis vor `to`, ohne den Rest auszuschreiben. */
const sliceOf = (piece: Piece, from: number, to: number): string => {
  if (typeof piece === "string") return piece.slice(from, to);
  const { repeated } = piece;
  const skipped = Math.floor(from / repeated.length);
  const end = Math.min(to, lengthOf(piece));
  const times = Math.ceil(end / repeated.length) - skipped;
  const start = skipped * repeated.length;
  return repeated.repeat(times).slice(from - start, end - start);
};

/** Die Zeichen von `from` bis vor `to`, und wie viele es insgesamt sind. */
const stretchOf = (pieces: Piece[], from: number, to: number): { stretch: string; total: number } => {
  const found: string[] = [];
  const total = pieces.reduce((at, piece) => {
    const end = at + lengthOf(piece);
    if (end > from && at < to) found.push(sliceOf(piece, Math.max(from - at, 0), to - at));
    return end;
  }, 0);
  return { stretch: found.join(""), total };
};

/**
 * A stretch of a long text, with a note on how to get the rest; the whole text when it is short.
 * Cut at a line break where there is one near the end, so a table row stays whole.
 */
export const pageOf = (text: string | Piece[], offset = 0, limit = PAGE_CHARACTERS): string => {
  // Ein Zeichen mehr, um zu sehen, ob der Abschnitt vor einem Umbruch endet.
  const { stretch, total } = stretchOf(typeof text === "string" ? [text] : text, offset, offset + limit + 1);
  if (offset === 0 && total <= limit) return stretch;
  const start = Math.min(offset, total);
  const lineBreak = stretch.lastIndexOf("\n", limit);
  const isCut = start + limit < total;
  const length = isCut && lineBreak > limit / 2 ? lineBreak + 1 : Math.min(limit, total - start);
  const end = start + length;
  const rest =
    end < total
      ? `\n\n[Zeichen ${start}–${end} von ${total}. Weiter mit offset=${end}.]`
      : `\n\n[Zeichen ${start}–${end} von ${total}, Ende.]`;
  return `${stretch.slice(0, length)}${rest}`;
};
