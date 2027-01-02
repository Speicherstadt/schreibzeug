import { describe, expect, it } from "vitest";
import { type LockedUndoWindow, refuseLockedUndo } from "../src/locked-undo";

const CELL = { name: "g_oUndoRedoCell" };
const SHEET = { name: "g_oUndoRedoWorksheet" };
const ADD_ROWS = 1;
const ROW_HEIGHT = 2;
const OTHER = 3;
/** Ihre Änderung ist schon da, nur der Eintrag noch nicht weg. */
const OTHER_DONE = 4;
const OTHER_AGAIN = 5;

/** cell/model/UndoRedo.js UndoRedoItemSerializable: eine Zelle im Blatt „1“. */
const cell = (nRow: number, nCol: number, nSheetId = "1") => ({
  oClass: CELL,
  nActionType: 9,
  nSheetId,
  oData: { nRow, nCol },
});

const locked = (row: number, col: number, type = OTHER, element: object = {}) => ({
  Element: {
    sheetId: "1",
    type: 1,
    subType: null,
    rangeOrObjectId: { r1: row, c1: col, r2: row, c2: col },
    ...element,
  },
  getType: () => type,
});

/** Ein eigener, gesendeter Schritt und die Sperren der anderen. */
const start = (reverse: unknown[], locks: ReturnType<typeof locked>[]) => {
  const change = {
    isReverted: false,
    SetReverted: (isReverted: boolean) => {
      change.isReverted = isReverted;
    },
  };
  const range = { Position: 1, Length: 1 };
  const history = {
    Changes: [null, change],
    OwnRanges: [range],
    GetReverseOwnChanges: () => {
      history.OwnRanges.pop();
      change.SetReverted(true);
      return reverse;
    },
  };
  const win = {
    AscCommon: { CollaborativeEditing: { CoHistory: history, m_arrNeedUnlock: locks } },
    AscCommonExcel: { g_oUndoRedoCell: CELL, g_oUndoRedoWorksheet: SHEET },
    AscCH: {
      historyitem_Worksheet_AddRows: ADD_ROWS,
      historyitem_Worksheet_RemoveRows: 11,
      historyitem_Worksheet_AddCols: 12,
      historyitem_Worksheet_RemoveCols: 13,
      historyitem_Worksheet_ShiftCellsLeft: 14,
      historyitem_Worksheet_ShiftCellsRight: 15,
      historyitem_Worksheet_ShiftCellsTop: 16,
      historyitem_Worksheet_ShiftCellsBottom: 17,
      historyitem_Worksheet_MoveRange: 18,
    },
  } as unknown as LockedUndoWindow;
  const state = { refused: 0 };
  refuseLockedUndo(win, () => {
    state.refused += 1;
  });
  return { history, change, range, state, locks, undo: () => history.GetReverseOwnChanges() };
};

describe("refuseLockedUndo", () => {
  it("nimmt nichts zurück, solange jemand anderes in der Zelle schreibt, und danach doch", () => {
    const step = [cell(0, 1)];
    const sheet = start(step, [locked(0, 1)]);
    expect(sheet.undo()).toEqual([]);
    expect(sheet.state.refused).toBe(1);
    // Der Schritt steht wieder da wie vorher.
    expect(sheet.history.OwnRanges).toEqual([sheet.range]);
    expect(sheet.change.isReverted).toBe(false);

    sheet.locks.length = 0;
    expect(sheet.undo()).toBe(step);
    expect(sheet.state.refused).toBe(1);
  });

  it("lehnt einen Schritt über mehrere Zellen ganz ab, wenn eine davon belegt ist", () => {
    const sheet = start([cell(0, 1), cell(1, 1), cell(2, 1)], [locked(2, 1, OTHER_AGAIN)]);
    expect(sheet.undo()).toEqual([]);
  });

  it.each([
    ["eine andere Zelle", locked(5, 5)],
    ["dieselbe Zelle auf einem anderen Blatt", locked(0, 1, OTHER, { sheetId: "2" })],
    ["jemand, dessen Wert schon da ist", locked(0, 1, OTHER_DONE)],
    ["eine Sperre für neue Zeilen", locked(0, 1, OTHER, { subType: 4 })],
    ["ein Diagramm", locked(0, 1, OTHER, { type: 2, rangeOrObjectId: "chart" })],
  ])("nimmt zurück, obwohl gesperrt ist: %s", (_, lock) => {
    const step = [cell(0, 1)];
    const sheet = start(step, [lock]);
    expect(sheet.undo()).toBe(step);
    expect(sheet.state.refused).toBe(0);
  });

  it("nimmt zurück wie bisher, wenn der Schritt Zellen verschiebt: Ihre Plätze stimmen dann nicht", () => {
    const step = [{ oClass: SHEET, nActionType: ADD_ROWS, nSheetId: "1", oData: {} }, cell(0, 1)];
    expect(start(step, [locked(0, 1)]).undo()).toBe(step);
  });

  it("prüft die Zellen auch, wenn sich mit ihnen die Höhe der Zeile änderte", () => {
    const step = [{ oClass: SHEET, nActionType: ROW_HEIGHT, nSheetId: "1", oData: { index: 0 } }, cell(0, 1)];
    expect(start(step, [locked(0, 1)]).undo()).toEqual([]);
  });
});
