import { describe, expect, it, vi } from "vitest";
import { type LockedUndoWindow, refuseLockedUndo } from "../src/locked-undo";

const ADD_ROWS = 1;
const ROW_HEIGHT = 2;
const SORT = 3;
const REMOVE_CELL = 4;
const REMOVE_ROWS = 11;
const MOVE_RANGE = 18;
const OTHER = 3;
/** Ihre Änderung ist schon da, nur der Eintrag noch nicht weg. */
const OTHER_DONE = 4;
const OTHER_AGAIN = 5;

type Place = { nRow: number; nCol: number };
type Area = { r1: number; c1: number; r2: number; c2: number };
type Moved = { nActionType: number; oData: { from: number; to: number } };

const CELL = { name: "g_oUndoRedoCell" };
/** Wie cell/model/UndoRedo.js: schreibt den neuen Platz in das, was es bekommt; `false`, wenn es ihn nicht mehr gibt. */
const shifted = (row: number, { nActionType, oData: { from, to } }: Moved): number | false => {
  if (nActionType === ADD_ROWS) return row >= from ? row + to - from + 1 : row;
  if (nActionType !== REMOVE_ROWS || row < from) return row;
  return row > to && row - (to - from + 1);
};
type MovedCells = { nActionType: number; oData: { from: Area; to: Area } };
/** Rückt den Platz nach, gleich auf welchem Blatt `to` liegt. */
const moveWith = (area: Area, { oData: { from, to } }: MovedCells): void => {
  if (area.r1 < from.r1 || area.r2 > from.r2 || area.c1 < from.c1 || area.c2 > from.c2) return;
  const [down, right] = [to.r1 - from.r1, to.c1 - from.c1];
  Object.assign(area, {
    r1: area.r1 + down,
    r2: area.r2 + down,
    c1: area.c1 + right,
    c2: area.c2 + right,
  });
};
const isMovedCells = (other: Moved | MovedCells): other is MovedCells => other.nActionType === MOVE_RANGE;
const SHEET = {
  CommuteRelatedCell: (place: Place, other: Moved | MovedCells) => {
    if (isMovedCells(other)) {
      const area = { r1: place.nRow, c1: place.nCol, r2: place.nRow, c2: place.nCol };
      moveWith(area, other);
      Object.assign(place, { nRow: area.r1, nCol: area.c1 });
      return true;
    }
    const row = shifted(place.nRow, other);
    if (row !== false) place.nRow = row;
    return row !== false;
  },
  CommuteRelatedRange: (area: Area, other: Moved | MovedCells) => {
    if (isMovedCells(other)) {
      moveWith(area, other);
      return true;
    }
    const rows = [shifted(area.r1, other), shifted(area.r2, other)] as const;
    if (rows[0] !== false && rows[1] !== false) Object.assign(area, { r1: rows[0], r2: rows[1] });
    return rows[0] !== false && rows[1] !== false;
  },
};

const change = (oClass: object, nActionType: number, oData: object, isReverted = false) => ({
  oClass,
  nActionType,
  nSheetId: "1",
  oData,
  IsReverted: () => isReverted,
});
const cell = (nRow: number, nCol: number) => change(CELL, 9, { nRow, nCol });
const rows = (type: number, from: number, to = from, isReverted = false) =>
  change(SHEET, type, { from, to }, isReverted);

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

/** Ein eigener, gesendeter Schritt, was danach kam, und die Sperren der anderen. */
const start = (own: object[], locks: ReturnType<typeof locked>[], later: object[] = []) => {
  const range = { Position: 1, Length: own.length };
  const reversed = [{}];
  const reverse = vi.fn(() => reversed);
  const history = { Changes: [null, ...own, ...later], OwnRanges: [range], GetReverseOwnChanges: reverse };
  const win = {
    AscCommon: { CollaborativeEditing: { CoHistory: history, m_arrNeedUnlock: locks } },
    AscCommonExcel: { g_oUndoRedoCell: CELL, g_oUndoRedoWorksheet: SHEET },
    AscCH: {
      historyitem_Worksheet_Sort: SORT,
      historyitem_Worksheet_AddRows: ADD_ROWS,
      historyitem_Worksheet_RemoveRows: REMOVE_ROWS,
      historyitem_Worksheet_AddCols: 12,
      historyitem_Worksheet_RemoveCols: 13,
      historyitem_Worksheet_ShiftCellsLeft: 14,
      historyitem_Worksheet_ShiftCellsRight: 15,
      historyitem_Worksheet_ShiftCellsTop: 16,
      historyitem_Worksheet_ShiftCellsBottom: 17,
      historyitem_Worksheet_MoveRange: MOVE_RANGE,
    },
  } as unknown as LockedUndoWindow;
  const onRefused = vi.fn();
  refuseLockedUndo(win, onRefused);
  const undo = () => history.GetReverseOwnChanges();
  const expectRefused = () => {
    onRefused.mockClear();
    expect(undo()).toEqual([]);
    expect(onRefused).toHaveBeenCalledOnce();
    // Schon das Fragen nach den Gegenstücken rechnet im Verlauf um und nähme den Schritt heraus.
    expect(reverse).not.toHaveBeenCalled();
    expect(history.OwnRanges).toEqual([range]);
  };
  const expectUndone = () => {
    onRefused.mockClear();
    expect(undo()).toBe(reversed);
    expect(onRefused).not.toHaveBeenCalled();
  };
  return { locks, expectRefused, expectUndone };
};

describe("refuseLockedUndo", () => {
  it("nimmt nichts zurück, solange jemand anderes in der Zelle schreibt, und danach doch", () => {
    const sheet = start([cell(0, 1)], [locked(0, 1)]);
    sheet.expectRefused();
    sheet.expectRefused();
    sheet.locks.length = 0;
    sheet.expectUndone();
  });

  it("lehnt einen Schritt über mehrere Zellen ganz ab, wenn eine davon belegt ist", () => {
    start([cell(0, 1), cell(1, 1), cell(2, 1)], [locked(2, 1, OTHER_AGAIN)]).expectRefused();
  });

  it("sucht die Zelle dort, wo sie jetzt ist, und lässt den Verlauf dabei, wie er ist", () => {
    const own = cell(4, 1);
    const sheet = start([own], [locked(5, 1)], [rows(ADD_ROWS, 1)]);
    sheet.expectRefused();
    sheet.expectRefused();
    expect(own.oData).toEqual({ nRow: 4, nCol: 1 });
    start([cell(4, 1)], [locked(4, 1)], [rows(ADD_ROWS, 1)]).expectUndone();
    // Die Zeile ist wieder weg: Was zurückgenommen ist, zählt nicht.
    start([cell(4, 1)], [locked(4, 1)], [rows(ADD_ROWS, 1, 1, true)]).expectRefused();
  });

  it("lässt die Zelle, wo sie ist, wenn jemand auf einem anderen Blatt eine Zeile einfügt", () => {
    const elsewhere = { ...rows(ADD_ROWS, 1), nSheetId: "2" };
    start([cell(4, 1)], [locked(4, 1)], [elsewhere]).expectRefused();
    start([cell(4, 1)], [locked(5, 1)], [elsewhere]).expectUndone();
    const sort = change(SHEET, SORT, { bbox: { r1: 1, c1: 0, r2: 6, c2: 3 } });
    start([sort], [locked(1, 1)], [elsewhere]).expectRefused();
    start([sort], [locked(7, 1)], [elsewhere]).expectUndone();
  });

  it("überlässt es der Engine, wenn jemand die Zellen auf ein anderes Blatt verschoben hat", () => {
    const moveTo = (sheetIdTo: string) => {
      const from = { r1: 4, c1: 1, r2: 5, c2: 1 };
      return change(SHEET, MOVE_RANGE, { from, to: { r1: 7, c1: 2, r2: 8, c2: 2 }, sheetIdTo });
    };
    const sort = change(SHEET, SORT, { bbox: { r1: 4, c1: 1, r2: 5, c2: 1 } });
    for (const own of [cell(4, 1), sort]) {
      start([own], [locked(7, 2)], [moveTo("2")]).expectUndone();
      // Auf demselben Blatt wandern sie mit.
      start([own], [locked(7, 2)], [moveTo("1")]).expectRefused();
    }
    // Erst nachgerückt, dann weg: Es zählt, wo sie beim Verschieben lag.
    const sortAbove = change(SHEET, SORT, { bbox: { r1: 3, c1: 1, r2: 4, c2: 1 } });
    for (const own of [cell(3, 1), sortAbove])
      start([own], [locked(4, 1)], [rows(ADD_ROWS, 1), moveTo("2")]).expectUndone();
    start([cell(6, 1)], [locked(6, 1)], [moveTo("2")]).expectRefused();
  });

  it("rechnet nur mit dem um, was Zellen verschiebt: Nach einem großen Einfügen stünde der Editor sonst still", () => {
    const commute = vi.spyOn(SHEET, "CommuteRelatedCell");
    const typed = Array.from({ length: 50 }, (_, row) => cell(row, 5));
    start([cell(4, 1), cell(5, 1)], [locked(6, 1)], [...typed, rows(ADD_ROWS, 1), ...typed]).expectRefused();
    expect(commute).toHaveBeenCalledTimes(2);
    commute.mockRestore();
  });

  it("überlässt es der Engine, wenn es eine der Zellen nicht mehr gibt: Sie nimmt dann nichts zurück", () => {
    start([cell(4, 1), cell(5, 1)], [locked(4, 1)], [rows(REMOVE_ROWS, 4)]).expectUndone();
  });

  it("lehnt Sortieren ab, wenn jemand in den sortierten Zellen schreibt", () => {
    const sort = change(SHEET, SORT, { bbox: { r1: 1, c1: 0, r2: 6, c2: 3 } });
    start([sort], [locked(3, 1)]).expectRefused();
    start([sort], [locked(7, 1)]).expectUndone();
    start([sort], [locked(7, 1)], [rows(ADD_ROWS, 0)]).expectRefused();
    expect(sort.oData).toEqual({ bbox: { r1: 1, c1: 0, r2: 6, c2: 3 } });
  });

  it.each([
    ["eine andere Zelle", locked(5, 5)],
    ["dieselbe Zelle auf einem anderen Blatt", locked(0, 1, OTHER, { sheetId: "2" })],
    ["jemand, dessen Wert schon da ist", locked(0, 1, OTHER_DONE)],
    ["eine Sperre für neue Zeilen", locked(0, 1, OTHER, { subType: 4 })],
    ["ein Diagramm", locked(0, 1, OTHER, { type: 2, rangeOrObjectId: "chart" })],
  ])("nimmt zurück, obwohl gesperrt ist: %s", (_, lock) => {
    start([cell(0, 1)], [lock]).expectUndone();
  });

  it("nimmt zurück wie bisher, wenn der Schritt Zellen verschiebt: Ihre Plätze stimmen dann nicht", () => {
    start([rows(ADD_ROWS, 0), cell(0, 1)], [locked(0, 1)]).expectUndone();
  });

  it("prüft die Zellen auch, wenn sich mit ihnen die Höhe der Zeile änderte oder sie ganz geleert sind", () => {
    start([change(SHEET, ROW_HEIGHT, { index: 0 }), cell(0, 1)], [locked(0, 1)]).expectRefused();
    start([change(SHEET, REMOVE_CELL, { nRow: 0, nCol: 1 })], [locked(0, 1)]).expectRefused();
  });
});
