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

/** cell/model/UndoRedo.js UndoRedoItemSerializable; was die ganze Mappe betrifft, nennt kein Blatt. */
type SheetChange = { nSheetId?: string | null };
type Changes = { prototype: { CommuteRelated(undone: SheetChange, later: SheetChange): boolean } };

/** Die Klassen, die den Platz einer Änderung umrechnen. */
const PLACED = [
  "UndoRedoCell",
  "UndoRedoWoorksheet",
  "UndoRedoRowCol",
  "UndoRedoComment",
  "UndoRedoAutoFilters",
] as const;

/** Aus dem Rahmen der Tabelle (CellWindow). */
export type UndoSheetsWindow = { AscCommonExcel: Record<(typeof PLACED)[number], Changes> };

/** Ob `later` Zellen auf dem Blatt von `change` verschieben kann. */
export const mayShareSheet = (change: SheetChange, later: SheetChange): boolean =>
  !change.nSheetId || !later.nSheetId || change.nSheetId === later.nSheetId;

export const undoOnOwnSheet = ({ AscCommonExcel }: UndoSheetsWindow): void => {
  for (const name of PLACED) {
    const { prototype } = AscCommonExcel[name];
    const { CommuteRelated: follow } = prototype;
    prototype.CommuteRelated = function (undone, later) {
      return mayShareSheet(undone, later) ? follow.call(this, undone, later) : true;
    };
  }
};
