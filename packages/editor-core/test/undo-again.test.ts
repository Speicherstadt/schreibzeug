import { describe, expect, it } from "vitest";
import { type UndoAgainWindow, undoPastLines } from "../src/undo-again";

const AscCH = {
  historyitem_Worksheet_AddRows: 1,
  historyitem_Worksheet_RemoveRows: 2,
  historyitem_Worksheet_AddCols: 3,
  historyitem_Worksheet_RemoveCols: 4,
  historyitem_Worksheet_ShiftCellsLeft: 5,
  historyitem_Worksheet_ShiftCellsRight: 6,
  historyitem_Worksheet_ShiftCellsTop: 7,
  historyitem_Worksheet_ShiftCellsBottom: 8,
  historyitem_Worksheet_MoveRange: 9,
};
const {
  historyitem_Worksheet_AddRows: ADD,
  historyitem_Worksheet_RemoveRows: REMOVE,
  historyitem_Worksheet_AddCols: ADD_COLUMNS,
  historyitem_Worksheet_RemoveCols: REMOVE_COLUMNS,
  historyitem_Worksheet_ShiftCellsBottom: SHIFT_DOWN,
  historyitem_Worksheet_MoveRange: MOVE,
} = AscCH;
const ROW_HEIGHT = 20;

type Area = { r1: number; c1: number; r2: number; c2: number };
type Change = {
  oClass: object;
  nActionType: number;
  nSheetId: string;
  oData: object;
  isReverted: boolean;
  SetReverted(isReverted: boolean): void;
};

/**
 * Wie die Engine: `UndoOwnPoint` (common/collaborativeHistory.js) rechnet das Gegenstück des letzten Schritts mit allem
 * Späteren um, das nicht markiert ist, und hängt es ohne Markierung an. Es teilt seine Daten mit dem Schritt.
 */
const start = () => {
  const followed: unknown[] = [];
  const sheetChanges = {
    CommuteRelated: (_undone: object, later: object) => {
      followed.push(later);
      return true;
    },
    /** Gab auch einer Zelle in gelöschten Zeilen einen Platz, außer in der ersten. */
    CommuteRelatedCell2: (row: number, _column: number, _change: object) => row > 0,
    /** Hier nur für Zeilen. */
    CommuteRelatedRange: (area: Area, { nActionType, oData }: { nActionType: number; oData: object }) => {
      const { from, to } = oData as { from: number; to: number };
      const by = nActionType === ADD ? to - from + 1 : from - to - 1;
      if (area.r1 >= from) Object.assign(area, { r1: area.r1 + by, r2: area.r2 + by });
      return true;
    },
  };
  const change = (
    nActionType: number,
    oData: object,
    { nSheetId = "1", oClass = sheetChanges as object } = {},
  ) => {
    const made: Change = {
      oClass,
      nActionType,
      nSheetId,
      oData,
      isReverted: false,
      SetReverted: (isReverted) => {
        made.isReverted = isReverted;
      },
    };
    return made;
  };
  const OPPOSITE: Record<number, number> = { [ADD]: REMOVE, [REMOVE]: ADD };
  const history = {
    Changes: [] as (Change | null)[],
    OwnRanges: [] as { Position: number; Length: number }[],
    UndoOwnPoint: () => {
      const step = history.OwnRanges.pop();
      if (!step) return [];
      const end = step.Position + step.Length;
      const own = history.Changes.slice(step.Position, end).filter((each) => each !== null);
      const back = own.map((each) => change(OPPOSITE[each.nActionType] ?? each.nActionType, each.oData));
      const later = history.Changes.slice(end).filter((each) => each !== null);
      const isPossible = back.every((each) =>
        later.every((other) => other.isReverted || sheetChanges.CommuteRelated(each, other)),
      );
      if (!isPossible) return [];
      for (const each of own) each.SetReverted(true);
      history.Changes.push(...back);
      return back;
    },
  };
  undoPastLines({
    AscCommon: { CollaborativeEditing: { CoHistory: history } },
    AscCommonExcel: { g_oUndoRedoWorksheet: sheetChanges },
    AscCH,
  } as unknown as UndoAgainWindow);
  const own = (...changes: Change[]) => {
    history.OwnRanges.push({ Position: history.Changes.length, Length: changes.length });
    history.Changes.push(...changes);
  };
  return { history, followed, sheetChanges, change, own, undo: () => history.UndoOwnPoint() as Change[] };
};

it("leaves a step taken back and its counterpart out for the steps before it", () => {
  const { change, own, undo, history } = start();
  const step = change(ADD, { from: 1, to: 1 });
  own(step);
  const [counterpart] = undo();
  expect([step.isReverted, counterpart?.isReverted]).toEqual([true, true]);
  expect(history.Changes).toEqual([step, counterpart]);
});

/** `own`: was Anna tat. `other`: was Ben danach tat, und wo es ohne Annas Schritt läge. `back`: wo ihr Gegenstück liegt. */
describe.each([
  { own: [REMOVE, 3, 3], other: [ADD, 4, 4], expected: { back: [3, 3], other: [5, 5] } },
  { own: [REMOVE, 3, 5], other: [ADD, 4, 4], expected: { back: [3, 5], other: [7, 7] } },
  { own: [REMOVE, 3, 3], other: [ADD, 3, 4], expected: { back: [5, 5], other: [3, 4] } },
  { own: [REMOVE, 3, 4], other: [REMOVE, 3, 3], expected: { back: [3, 4], other: [5, 5] } },
  { own: [REMOVE, 5, 5], other: [REMOVE, 1, 2], expected: { back: [3, 3], other: [1, 2] } },
  { own: [ADD, 3, 3], other: [ADD, 6, 7], expected: { back: [3, 3], other: [5, 6] } },
  { own: [ADD, 3, 3], other: [ADD, 1, 2], expected: { back: [5, 5], other: [1, 2] } },
  { own: [ADD, 3, 4], other: [REMOVE, 5, 5], expected: { back: [3, 4], other: [3, 3] } },
  { own: [ADD, 5, 5], other: [REMOVE, 1, 1], expected: { back: [4, 4], other: [1, 1] } },
])("taking back $own after someone did $other", ({ own, other, expected }) => {
  const lines = ([type = 0, from = 0, to = 0]: number[]) => [type, { from, to }] as const;

  it("puts both where they belong", () => {
    const sheet = start();
    sheet.own(sheet.change(...lines(own)));
    const later = sheet.change(...lines(other));
    sheet.history.Changes.push(null, later);
    const [back] = sheet.undo();
    expect(Object.values(back?.oData ?? {})).toEqual(expected.back);
    expect(Object.values(later.oData)).toEqual(expected.other);
  });
});

describe("a step that cannot be taken back", () => {
  it.each([
    { what: "deleted the inserted row", step: [ADD, 3], other: [REMOVE, 2, 4] },
    { what: "inserted a row between the inserted ones", step: [ADD, 3, 5], other: [ADD, 4] },
    { what: "deleted the rows around the deleted one", step: [REMOVE, 3], other: [REMOVE, 1, 5] },
    { what: "moved cells across the inserted row", step: [ADD, 3], other: [MOVE, 2, 4] },
    { what: "moved cells from both sides of the deleted row", step: [REMOVE, 3], other: [MOVE, 2, 3] },
  ])("stays, and everything stays in its place, when someone $what", ({ step, other }) => {
    const { change, own, undo, history } = start();
    const rows = (r1: number, r2: number): Area => ({ r1, c1: 0, r2, c2: 1 });
    const lines = ([type = 0, from = 0, to = from]: number[]) =>
      change(type, type === MOVE ? { from: rows(from, to), to: rows(10, 10 + to - from) } : { from, to });
    const mine = lines(step);
    own(mine);
    // Die erste rechnet die Engine schon um, an der zweiten scheitert es.
    const [far, near] = [change(ADD, { from: 20, to: 20 }), lines(other)];
    history.Changes.push(far, near);
    const before = structuredClone([mine.oData, far.oData, near.oData]);
    expect(undo()).toEqual([]);
    expect([mine.oData, far.oData, near.oData]).toEqual(before);
    expect([mine.isReverted, far.isReverted, near.isReverted]).toEqual([false, false, false]);
  });
});

describe("cells someone has moved meanwhile", () => {
  const area = (r1: number): Area => ({ r1, c1: 0, r2: r1, c2: 1 });

  it("lie where they would be without the step", () => {
    const { change, own, undo, history } = start();
    own(change(ADD, { from: 1, to: 1 }));
    const shifted = change(SHIFT_DOWN, area(6));
    const moved = change(MOVE, { from: area(8), to: area(0) });
    const toOther = change(MOVE, { from: area(8), to: area(8), sheetIdTo: "2" });
    history.Changes.push(shifted, moved, toOther);
    undo();
    expect(shifted.oData).toEqual(area(5));
    expect(moved.oData).toEqual({ from: area(7), to: area(0) });
    expect(toOther.oData).toEqual({ from: area(7), to: area(8), sheetIdTo: "2" });
  });
});

it("does not look for a cell in rows or columns that are deleted", () => {
  const { change, sheetChanges } = start();
  const rows = change(REMOVE, { from: 4, to: 5 });
  const columns = change(REMOVE_COLUMNS, { from: 4, to: 5 });
  const isThere = (row: number, column: number, later: Change) =>
    sheetChanges.CommuteRelatedCell2(row, column, later);
  expect([3, 4, 5, 6].map((row) => isThere(row, 5, rows))).toEqual([true, false, false, true]);
  expect([3, 4, 5, 6].map((column) => isThere(5, column, columns))).toEqual([true, false, false, true]);
  expect(isThere(5, 5, change(ADD, { from: 4, to: 5 }))).toBe(true);
});

it("is not bothered by columns, other sheets or what moves no cells", () => {
  const { change, own, undo, history, followed } = start();
  own(change(REMOVE, { from: 1, to: 1 }));
  const others = [
    change(ADD_COLUMNS, { from: 1, to: 1 }),
    change(ADD, { from: 1, to: 1 }, { nSheetId: "2" }),
    change(ROW_HEIGHT, { from: 1, to: 1 }),
    change(ADD, { from: 1, to: 1 }, { oClass: {} }),
  ];
  history.Changes.push(...others);
  const [back] = undo();
  expect(back?.oData).toEqual({ from: 1, to: 1 });
  expect(others.map(({ oData }) => oData)).toEqual(others.map(() => ({ from: 1, to: 1 })));
  expect(followed).toEqual([]);
});

it("leaves every other step to the engine", () => {
  const { change, own, undo, history, followed } = start();
  own(change(ROW_HEIGHT, { index: 3 }));
  const later = change(ADD, { from: 1, to: 1 });
  history.Changes.push(later);
  undo();
  expect(followed).toEqual([later]);
});
