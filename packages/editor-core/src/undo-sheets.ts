/*
 * „Rückgängig“ in der Tabelle, zu zweit, mit mehreren Blättern.
 *
 * Gesendetes nimmt die Engine dort zurück, wo seine Zellen inzwischen liegen, und rechnet dafür jede spätere Änderung
 * ein (cell/model/UndoRedo.js `CommuteRelated`). Die Blätter verglich sie dabei nicht: Fügte jemand auf einem anderen
 * Blatt eine Zeile ein, kam der alte Wert eine Zeile zu tief an, über dem, was dort stand.
 *
 * Nur der Platz ist gemeint. Formeln, die auf ein anderes Blatt zeigen, und gelöschte Blätter behandelt die Engine
 * davor, in `UndoRedoItemSerializable.CommuteRelated`.
 */

/** cell/model/UndoRedo.js UndoRedoItemSerializable. Das Blatt steht je nach Art an einer anderen Stelle. */
type SheetChange = {
  nSheetId?: string | null;
  /** Die Auswahl vor dem Schritt (CChangesPointChange); in der Umkehrung steht ihr Blatt unter `RedoSheetId`. */
  oData?: { Point?: { RedoSheetId?: string | null } | null } | null;
  /** Ein Diagramm, ein Bild oder eine Form (common/Drawings/DrawingsChanges.js). */
  oClass?: { Class?: { worksheet?: { Id: string } | null } | null } | null;
};
type Changes = { prototype: { CommuteRelated(undone: SheetChange, later: SheetChange): boolean } };

/** Aus dem Rahmen der Tabelle (CellWindow): die Klassen, die den Platz einer Änderung umrechnen. */
export type UndoSheetsWindow = {
  AscCommonExcel: Record<
    "UndoRedoCell" | "UndoRedoWoorksheet" | "UndoRedoRowCol" | "UndoRedoComment" | "UndoRedoAutoFilters",
    Changes
  >;
  AscDFH: { CChangesDrawingsObjectNoId: Changes };
};

const sheetOf = ({ nSheetId, oData, oClass }: SheetChange): string | null | undefined =>
  nSheetId ?? oData?.Point?.RedoSheetId ?? oClass?.Class?.worksheet?.Id;

/** Ob `later` verschieben kann, was `change` betrifft; nennt eine kein Blatt, entscheidet die Engine. */
export const mayShareSheet = (change: SheetChange, later: SheetChange): boolean => {
  const [sheet, other] = [sheetOf(change), sheetOf(later)];
  return !sheet || !other || sheet === other;
};

export const undoOnOwnSheet = ({ AscCommonExcel, AscDFH }: UndoSheetsWindow): void => {
  for (const { prototype } of [
    AscCommonExcel.UndoRedoCell,
    AscCommonExcel.UndoRedoWoorksheet,
    AscCommonExcel.UndoRedoRowCol,
    AscCommonExcel.UndoRedoComment,
    AscCommonExcel.UndoRedoAutoFilters,
    AscDFH.CChangesDrawingsObjectNoId,
  ]) {
    const { CommuteRelated: follow } = prototype;
    prototype.CommuteRelated = function (undone, later) {
      return mayShareSheet(undone, later) ? follow.call(this, undone, later) : true;
    };
  }
};
