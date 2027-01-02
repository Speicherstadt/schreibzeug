import { LOCKED_BY_OTHERS } from "./cell-lock";

/*
 * „Rückgängig“ in der Tabelle, zu zweit (#789).
 *
 * Gesendetes nimmt die Engine mit dem nächsten Speichern zurück (blocked-undo.ts) und fragt dafür nach keiner Sperre
 * (cell/view/WorkbookView.js `undo`). Schreibt jemand anderes gerade in so eine Zelle, kommt der alte Wert dort erst mit
 * dessen nächstem Speichern an, über seinen, und danach geht seiner hinaus: Beide sehen dauerhaft Verschiedenes.
 *
 * Deshalb bleibt ein Schritt stehen, solange eine seiner Zellen belegt ist, auch wenn es mehrere sind. Geprüft werden die
 * Gegenstücke, kurz bevor die Engine sie ausführt: Erst sie haben die Plätze von jetzt, auch wenn jemand darüber eine
 * Zeile eingefügt hat (common/collaborativeHistory.js `GetReverseOwnChanges`).
 *
 * Fügt der Schritt Zeilen, Spalten oder Zellen ein, löscht oder verschiebt er sie, nennen die Gegenstücke Plätze, die es
 * erst danach gibt. Solche Schritte nimmt der Editor zurück wie die Engine, statt sie ohne Grund abzulehnen. Ebenso, wenn
 * die andere Person erst in der Zelle anfängt, während das Zurücknehmen schon unterwegs ist.
 */

/** cell/model/UndoRedo.js UndoRedoItemSerializable; nur Änderungen an einer Zelle nennen Zeile und Spalte. */
type Reverse = {
  oClass?: unknown;
  nActionType: number;
  nSheetId?: string;
  oData?: { nRow?: number; nCol?: number } | null;
};

type Range = { r1: number; c1: number; r2: number; c2: number };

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
  AscCommonExcel: { g_oUndoRedoCell: unknown; g_oUndoRedoWorksheet: unknown };
  AscCH: Record<(typeof MOVES)[number], number>;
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

const covers = ({ Element }: ForeignLock, { nSheetId, oData }: Reverse): boolean => {
  const { r1, c1, r2, c2 } = Element.rangeOrObjectId as Range;
  const { nRow = -1, nCol = -1 } = oData ?? {};
  return Element.sheetId === nSheetId && r1 <= nRow && nRow <= r2 && c1 <= nCol && nCol <= c2;
};

/** `onRefused`: Der letzte Schritt steht noch, weil jemand anderes in einer seiner Zellen schreibt. */
export const refuseLockedUndo = (win: LockedUndoWindow, onRefused: () => void): void => {
  const editing = win.AscCommon.CollaborativeEditing;
  if (!editing) return;
  const { CoHistory: history } = editing;
  const { GetReverseOwnChanges: reverse } = history;
  const { g_oUndoRedoCell: CELL, g_oUndoRedoWorksheet: SHEET } = win.AscCommonExcel;
  const moves = new Set(MOVES.map((name) => win.AscCH[name]));
  const isLocked = (changes: Reverse[]): boolean => {
    if (changes.some(({ oClass, nActionType }) => oClass === SHEET && moves.has(nActionType))) return false;
    const held = editing.m_arrNeedUnlock.filter(isHeld);
    const cells = changes.filter(({ oClass, oData }) => oClass === CELL && oData?.nRow !== undefined);
    return held.some((lock) => cells.some((cell) => covers(lock, cell)));
  };
  history.GetReverseOwnChanges = () => {
    const range = history.OwnRanges.at(-1);
    const changes = reverse.call(history);
    if (!range || !isLocked(changes as Reverse[])) return changes;
    // Wie vorher, damit das nächste „Rückgängig“ denselben Schritt nimmt.
    history.OwnRanges.push(range);
    const own = history.Changes.slice(range.Position, range.Position + range.Length);
    for (const change of own)
      (change as { SetReverted?(isReverted: boolean): void } | null)?.SetReverted?.(false);
    onRefused();
    return [];
  };
};
