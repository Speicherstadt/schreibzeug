import type { SheetRows } from "../src";

/** Ein Blatt als Zeilen von Texten ab A1, wie man es sieht: Lücken als leere Zeilen und leere Zellen. */
export const valuesOf = (sheet: SheetRows | undefined): string[][] => {
  const values: string[][] = [];
  for (const { number, cells } of sheet?.rows ?? []) {
    while (values.length < number) values.push([]);
    const row = values[number - 1] ?? [];
    for (const { column, text } of cells) {
      while (row.length < column) row.push("");
      row.push(text);
    }
  }
  return values;
};
