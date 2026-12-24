/** Der Name einer Spalte, ab 0: 27 ist „AB“. */
export const columnName = (index: number): string =>
  index < 26
    ? String.fromCharCode(65 + index)
    : columnName(Math.floor(index / 26) - 1) + columnName(index % 26);

/**
 * Schreibt die Werte in den Bereich `target` (agent.ts), alle oder keinen: Was SetValue verschluckt,
 * prüft das Skript vorher und gibt es als CellRefusal zurück.
 *
 * Wer nicht mehr bearbeiten darf, bekommt seine Änderung zurückgenommen und trotzdem Erfolg gemeldet
 * (cell/model/History.js EndTransaction mit isActionLock, cell/api.js _onEndBuilderScript). So ist es
 * auch, nachdem das Relay die Verbindung endgültig beendet hat; der Zustand sagt dann „verbunden“, weil
 * die Engine die Aktion „Disconnect“ beendet (common/apiBase.js onDisconnect).
 */
export const CELL_SET = `
if (!Asc.editor.canEdit()) return { error: "readonly" };
const sheet = input.sheet ? Api.GetSheet(input.sheet) : Api.GetActiveSheet();
if (!sheet) return { error: "sheet" };
const width = input.values.reduce(function (most, row) { return Math.max(most, row.length); }, 1);
// SetValue writes every value as text the sheet then reads in its language (cell/apiBuilder.js
// checkFormat, Range.setValue): a number needs the decimal separator of the document's locale.
const culture = AscCommon.g_oDefaultCultureInfo;
const separator = (culture && culture.NumberDecimalSeparator) || ".";
const asText = function (value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "number") return String(value).replace(".", separator);
  if (typeof value === "boolean") return value ? "=TRUE()" : "=FALSE()";
  return value;
};
const values = input.values.map(function (row) {
  const full = [];
  for (let i = 0; i < width; i++) full.push(asText(row[i]));
  return full;
});
const target = sheet.GetRange(input.target);
const cells = target.range;
const top = cells.bbox.r1;
const left = cells.bbox.c1;
// In einem verbundenen Bereich schreibt SetValue jeden Wert in dessen erste Zelle, der letzte bliebe
// stehen (cell/apiBuilder.js): Leere Werte daneben gelten dort nicht, andere haben keinen Platz.
for (const merged of cells.worksheet.mergeManager.get(cells.bbox).all) {
  const area = merged.bbox;
  for (let row = Math.max(area.r1, top); row <= Math.min(area.r2, cells.bbox.r2); row++) {
    for (let column = Math.max(area.c1, left); column <= Math.min(area.c2, cells.bbox.c2); column++) {
      if (row === area.r1 && column === area.c1) continue;
      const first = values[area.r1 - top] && values[area.r1 - top][area.c1 - left];
      if (values[row - top][column - left] !== "" || first === undefined) return { error: "merged", row, column };
      values[row - top][column - left] = first;
    }
  }
}
// Eine Formel mit Fehler lässt die Zelle, wie sie war, und SetValue sagt es nicht
// (cell/model/Workbook.js Cell.setValueGetParsed: dann undefined). Deshalb vorher alle prüfen.
for (let row = 0; row < values.length; row++) {
  for (let column = 0; column < width; column++) {
    const value = values[row][column];
    if (!value.startsWith("=")) continue;
    let isTaken = true;
    cells.worksheet._getCell(top + row, left + column, function (cell) {
      isTaken = cell.setValueGetParsed(value) !== undefined;
    });
    if (!isTaken) return { error: "formula", row: top + row, column: left + column, formula: value, separator };
  }
}
const written = target.SetValue(values);
return written === false ? { error: "protected" } : { sheet: sheet.GetName(), range: input.target };`;

/** Warum CELL_SET nichts geschrieben hat; Zeile und Spalte ab 0. */
export type CellRefusal =
  | { error: "sheet" }
  | { error: "protected" }
  | { error: "readonly" }
  | { error: "merged"; row: number; column: number }
  | { error: "formula"; row: number; column: number; formula: string; separator: string };

const cellName = ({ row, column }: { row: number; column: number }): string =>
  `${columnName(column)}${row + 1}`;

export const whyNotSet = (refusal: CellRefusal, sheet = ""): string => {
  switch (refusal.error) {
    case "sheet":
      return `Ein Blatt „${sheet}“ gibt es nicht.`;
    case "protected":
      return "Der Bereich ist geschützt.";
    case "readonly":
      return "Der Tab nimmt keine Änderungen mehr an, nichts geändert. Die Person muss das Dokument neu laden.";
    case "merged":
      return `${cellName(refusal)} gehört zu verbundenen Zellen und nimmt keinen eigenen Wert; nichts geändert. Schreib nur in deren erste Zelle.`;
    case "formula":
      return `Die Formel „${refusal.formula}“ in ${cellName(refusal)} versteht die Tabelle nicht; nichts geändert. Kommazahlen brauchen darin „${refusal.separator}“.`;
  }
};
