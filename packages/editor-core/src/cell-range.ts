/** Bereiche einer Tabelle als Text, wie die Engine sie nimmt: „B2:D3“. */

const columnIndex = (letters: string): number =>
  [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** Der Name einer Spalte, ab 0: 27 ist „AB“. */
export const columnName = (index: number): string =>
  index < 26
    ? String.fromCharCode(65 + index)
    : columnName(Math.floor(index / 26) - 1) + columnName(index % 26);

/** The range the values fill, from the top left cell of `range`: "B2" with 2 × 3 values → "B2:D3". */
export const filledRange = (range: string, values: unknown[][]): string => {
  const [, letters = "A", row = "1"] = /^([A-Z]+)(\d+)/.exec(range.toUpperCase()) ?? [];
  const width = Math.max(1, ...values.map((cells) => cells.length));
  const left = columnIndex(letters);
  const top = Number(row);
  return `${letters}${top}:${columnName(left + width - 1)}${top + values.length - 1}`;
};

/** Die letzte Zelle eines Blatts (common/SerializeCommonWordExcel.js gc_nMaxCol, gc_nMaxRow). */
export const LAST_CELL = "XFD1048576";

export const fitsSheet = (range: string): boolean =>
  [...range.matchAll(/([A-Z]+)(\d+)/g)].every(
    ([, letters = "", row]) =>
      columnIndex(letters) <= columnIndex("XFD") && Number(row) >= 1 && Number(row) <= 1_048_576,
  );
