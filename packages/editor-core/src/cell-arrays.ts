import type { CellFormula, CellSheet, SheetCell } from "./cell-engine-types";

/**
 * Formeln mit mehreren Ergebnissen wie „=SEQUENCE(3)“: Die Engine schreibt sie auch in die Nachbarzellen und
 * passt deren Bereich beim Rechnen an. Schrumpft er auf eine Zelle oder fehlt ihm der Platz, macht sie ihn von
 * selbst nicht wieder groß (parserFormula.js `_checkAndHandleDynamicArraySizeChange`).
 */

const hasOtherSize = (formula: CellFormula): boolean => {
  const range = formula.getArrayFormulaRef();
  const size = formula.value?.getDimensions(true);
  if (!range || !size) return false;
  return size.row !== range.r2 - range.r1 + 1 || size.col !== range.c2 - range.c1 + 1;
};

/**
 * Rechnet (`calculate`), ohne einen dieser Bereiche anzupassen. Falsch, wenn einer jetzt eine andere Größe
 * bräuchte und vorher nicht: Dann stimmen seine Zellen nicht.
 */
export const calculateInPlace = (
  workbook: { getAllFormulas(): CellFormula[] },
  calculate: () => void,
): boolean => {
  const arrays = workbook
    .getAllFormulas()
    .filter((formula) => formula.getDynamicRef())
    .map((formula) => ({ formula, mark: formula.getCm(), isOff: hasOtherSize(formula) }));
  // Ohne ihr Zeichen rechnet die Engine sie wie eine Matrixformel mit festem Bereich. Wo schon „#SPILL!“ steht,
  // passt sie nichts an und braucht das Zeichen, um es wieder hinzuschreiben.
  const spilled = arrays.filter(({ formula }) => !(formula.aca && formula.ca));
  for (const { formula } of spilled) formula.setCm(null);
  try {
    calculate();
  } finally {
    for (const { formula, mark } of spilled) formula.setCm(mark);
  }
  return !arrays.some(({ formula, isOff }) => !isOff && hasOtherSize(formula));
};

/** Ob die Formel der Zelle beim Verlassen auch in die Nachbarzellen käme. */
export const fillsNeighbours = (
  { dynamicArrayManager }: CellSheet,
  { formulaParsed }: SheetCell,
): boolean => {
  const range = formulaParsed && dynamicArrayManager.getDynamicRangeByFormula(formulaParsed);
  return Boolean(range && !range.isOneCell());
};
