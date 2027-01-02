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

type Range = { r1: number; c1: number; r2: number; c2: number };

/** cell/model/UndoRedo.js UndoRedoItemSerializable. Das Blatt steht je nach Art an einer anderen Stelle. */
export type SheetChange = {
  nSheetId?: string | null | undefined;
  oData?: {
    /** Die Auswahl vor dem Schritt (CChangesPointChange); in der Umkehrung steht ihr Blatt unter `RedoSheetId`. */
    Point?: { RedoSheetId?: string | null } | null;
    /** Der Platz einer Zelle. */
    nRow?: number;
    nCol?: number;
    /** Der Platz sortierter Zellen. */
    bbox?: Range;
    /** Verschobene Zellen (UndoRedoData_FromTo), nur mit `sheetIdTo`; `nSheetId` ist das Blatt, von dem sie kommen. */
    from?: Range | null;
    sheetIdTo?: string | null;
  } | null;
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
const mayShareSheet = (change: SheetChange, later: SheetChange): boolean => {
  const [sheet, other] = [sheetOf(change), sheetOf(later)];
  return !sheet || !other || sheet === other;
};

/** Die Zellen, die `later` auf ein anderes Blatt bringt: ausgeschnitten und dort eingefügt. */
const takenAway = ({ nSheetId, oData }: SheetChange): Range | null =>
  oData?.from && oData.sheetIdTo && oData.sheetIdTo !== nSheetId ? oData.from : null;

/** Ein Kommentar zur ganzen Mappe nennt kein Blatt und steht doch in der ersten Zelle. */
const isIn = ({ r1, c1, r2, c2 }: Range, { nSheetId, oData }: SheetChange): boolean => {
  if (!nSheetId || !oData) return false;
  const { nRow, nCol, bbox, from, sheetIdTo } = oData;
  const cell = nRow !== undefined && nCol !== undefined && { r1: nRow, c1: nCol, r2: nRow, c2: nCol };
  return [cell, bbox, sheetIdTo && from].some(
    (place) => place && r1 <= place.r1 && place.r2 <= r2 && c1 <= place.c1 && place.c2 <= c2,
  );
};

/**
 * Rückt `undone` mit `follow` nach, wenn `later` auf demselben Blatt war; `false`, wenn es den Platz nicht mehr gibt.
 * Sind die Zellen auf einem anderen Blatt, rückte die Engine auf dem alten nach. Dort sind sie weg wie nach dem Löschen
 * ihrer Zeile.
 */
export const followOnSheet = (undone: SheetChange, later: SheetChange, follow: () => boolean): boolean => {
  if (!mayShareSheet(undone, later)) return true;
  const taken = takenAway(later);
  return taken ? !isIn(taken, undone) : follow();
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
      return followOnSheet(undone, later, () => follow.call(this, undone, later));
    };
  }
};
