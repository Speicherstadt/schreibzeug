import { LOCKED_BY_OTHERS } from "./cell-lock";
import { followOnSheet, type SheetChange } from "./undo-sheets";

/*
 * „Rückgängig“ in der Tabelle, zu zweit (#789).
 *
 * Gesendetes nimmt die Engine mit dem nächsten Speichern zurück (blocked-undo.ts) und fragt dafür nach keiner Sperre
 * (cell/view/WorkbookView.js `undo`). Schreibt jemand anderes gerade in so eine Zelle, kommt der alte Wert dort erst mit
 * dessen nächstem Speichern an, über seinen, und danach geht seiner hinaus: Beide sehen dauerhaft Verschiedenes.
 *
 * Deshalb bleibt ein Schritt stehen, solange eine seiner Zellen belegt ist, auch wenn es mehrere sind. Wo sie jetzt
 * liegen, rechnet der Editor mit Kopien aus, so wie die Engine beim Zurücknehmen (common/collaborativeHistory.js
 * `CommuteRelated`). Deren eigener Weg ginge nur einmal: `GetReverseOwnChanges` ändert dabei den Verlauf, auch die
 * Formeln darin, und ein zweiter Versuch rechnete noch einmal um.
 *
 * Schritte, die Zeilen, Spalten oder Zellen einfügen, löschen oder verschieben, nimmt der Editor zurück wie die Engine,
 * statt sie ohne Grund abzulehnen: Ihre Zellen liegen danach woanders. Ebenso, wenn die andere Person erst in der Zelle
 * anfängt, während das Zurücknehmen schon unterwegs ist.
 */

type Cell = { nRow: number; nCol: number };
type Range = { r1: number; c1: number; r2: number; c2: number };

/** cell/model/UndoRedo.js UndoRedoItemSerializable; was davon da ist, hängt von der Art ab. */
type Change = SheetChange & {
  nActionType?: number;
  IsReverted?(): boolean;
};

/** cell/model/CollaborativeEditing.js CLock */
type ForeignLock = {
  Element: { sheetId: string; type: number; subType: number | null; rangeOrObjectId: unknown };
  getType(): number;
};

type OwnHistory = {
  Changes: unknown[];
  OwnRanges: { Position: number; Length: number }[];
  /** Die Gegenstücke zum letzten eigenen Schritt, der damit aus `OwnRanges` fällt. */
  GetReverseOwnChanges(): unknown[];
};

/** cell/model/History.js `AscCH`: was Zellen an einen anderen Platz bringt. */
const MOVES = [
  "historyitem_Worksheet_AddRows",
  "historyitem_Worksheet_RemoveRows",
  "historyitem_Worksheet_AddCols",
  "historyitem_Worksheet_RemoveCols",
  "historyitem_Worksheet_ShiftCellsLeft",
  "historyitem_Worksheet_ShiftCellsRight",
  "historyitem_Worksheet_ShiftCellsTop",
  "historyitem_Worksheet_ShiftCellsBottom",
  "historyitem_Worksheet_MoveRange",
] as const;

/** Aus dem Rahmen der Tabelle (CellWindow). */
export type LockedUndoWindow = {
  AscCommon: {
    CollaborativeEditing?: { CoHistory: OwnHistory; m_arrNeedUnlock: ForeignLock[] } | undefined;
  };
  AscCommonExcel: {
    g_oUndoRedoCell: unknown;
    /** Schreiben in `place`, wo es nach der Änderung `later` liegt; `false`, wenn es das dann nicht mehr gibt. */
    g_oUndoRedoWorksheet: {
      CommuteRelatedCell(place: Cell, later: Change): boolean;
      CommuteRelatedRange(place: Range, later: Change): boolean;
    };
  };
  AscCH: Record<(typeof MOVES)[number] | "historyitem_Worksheet_Sort", number>;
};

/** cell/apiDefines.js c_oAscLockTypeElem.Range */
const RANGE = 1;
/** common/commonDefines.js kLockTypeOther3: wieder gesperrt, bevor die vorige Änderung im Blatt war. */
const LOCKED_AGAIN = 5;

/** Ob jemand anderes gerade in diesen Zellen schreibt; wessen Änderung schon da ist, der ist fertig. */
const isHeld = (lock: ForeignLock): boolean => {
  const { type, subType } = lock.Element;
  const holder = lock.getType();
  return type === RANGE && subType === null && (holder === LOCKED_BY_OTHERS || holder === LOCKED_AGAIN);
};

const overlaps = ({ Element }: ForeignLock, { sheet, area }: { sheet: string; area: Range }): boolean => {
  const { r1, c1, r2, c2 } = Element.rangeOrObjectId as Range;
  return Element.sheetId === sheet && r1 <= area.r2 && area.r1 <= r2 && c1 <= area.c2 && area.c1 <= c2;
};

/** `onRefused`: Der letzte Schritt steht noch, weil jemand anderes in einer seiner Zellen schreibt. */
export const refuseLockedUndo = (win: LockedUndoWindow, onRefused: () => void): void => {
  const editing = win.AscCommon.CollaborativeEditing;
  if (!editing) return;
  const { CoHistory: history } = editing;
  const { GetReverseOwnChanges: reverse } = history;
  const { g_oUndoRedoCell: CELL, g_oUndoRedoWorksheet: SHEET } = win.AscCommonExcel;
  const SORT = win.AscCH.historyitem_Worksheet_Sort;
  const moves = new Set<number | undefined>(MOVES.map((name) => win.AscCH[name]));
  const isMove = ({ oClass, nActionType }: Change) => oClass === SHEET && moves.has(nActionType);

  /** Die Zellen einer eigenen Änderung, wo sie jetzt liegen; `null`, wenn es sie nicht mehr gibt. */
  const areaNow = (
    { oClass, nActionType, nSheetId, oData }: Change,
    later: Change[],
  ): Range | null | undefined => {
    const { nRow, nCol, bbox } = oData ?? {};
    if ((oClass === CELL || oClass === SHEET) && nRow !== undefined && nCol !== undefined) {
      const cell = { nRow, nCol };
      const isThere = later.every((each) =>
        followOnSheet({ nSheetId, oData: cell }, each, () => SHEET.CommuteRelatedCell(cell, each)),
      );
      return isThere ? { r1: cell.nRow, c1: cell.nCol, r2: cell.nRow, c2: cell.nCol } : null;
    }
    if (oClass !== SHEET || nActionType !== SORT || !bbox) return undefined;
    const area = { r1: bbox.r1, c1: bbox.c1, r2: bbox.r2, c2: bbox.c2 };
    const isThere = later.every((each) =>
      followOnSheet({ nSheetId, oData: { bbox: area } }, each, () => SHEET.CommuteRelatedRange(area, each)),
    );
    return isThere ? area : null;
  };
  const isLocked = (): boolean => {
    const held = editing.m_arrNeedUnlock.filter(isHeld);
    const step = history.OwnRanges.at(-1);
    if (!step || held.length === 0) return false;
    const changes = history.Changes as (Change | null)[];
    const end = step.Position + step.Length;
    const own = changes.slice(step.Position, end).filter((change) => change !== null);
    if (own.some(isMove)) return false;
    // Nur was Zellen verschiebt, ändert ihren Platz; alles andere kostete nach einem großen Einfügen Sekunden.
    const later = changes
      .slice(end)
      .filter((change) => change !== null)
      .filter((change) => isMove(change) && !change.IsReverted?.());
    const areas = own.map((change) => ({ sheet: change.nSheetId ?? "", area: areaNow(change, later) }));
    // Fehlt eine der Zellen inzwischen, nimmt die Engine vom ganzen Schritt nichts zurück.
    if (areas.some(({ area }) => area === null)) return false;
    return areas.some(({ sheet, area }) => area && held.some((lock) => overlaps(lock, { sheet, area })));
  };
  history.GetReverseOwnChanges = () => {
    if (!isLocked()) return reverse.call(history);
    onRefused();
    return [];
  };
};
