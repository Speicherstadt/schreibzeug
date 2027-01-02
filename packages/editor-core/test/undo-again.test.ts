import { describe, expect, it } from "vitest";
import { countUndoneInPairs, type UndoAgainWindow } from "../src/undo-again";

const SHEET = { name: "g_oUndoRedoWorksheet" };
const ADD_ROWS = 1;
const ROW_HEIGHT = 9;
const MOVES = ["AddRows", "RemoveRows", "AddCols", "RemoveCols", "MoveRange"] as const;
const SHIFTS = ["Left", "Right", "Top", "Bottom"] as const;

type Change = NonNullable<
  NonNullable<UndoAgainWindow["AscCommon"]["CollaborativeEditing"]>["CoHistory"]["Changes"][number]
>;

const change = (nActionType: number, { oClass = SHEET, nSheetId = "1" } = {}): Change => {
  const state = { isReverted: false };
  return {
    oClass,
    nActionType,
    nSheetId,
    IsReverted: () => state.isReverted,
    SetReverted: (isReverted) => {
      state.isReverted = isReverted;
    },
  };
};
const rowAdded = () => change(ADD_ROWS);

/**
 * Wie common/collaborativeHistory.js `UndoOwnPoint`: markiert den Schritt und hängt sein Gegenstück an, in der Tabelle
 * ohne Markierung. `isPossible` ist `false`, wenn es die Zellen nicht mehr gibt: Dann fällt der Schritt nur heraus.
 */
const start = (own: Change[], later: (Change | null)[] = [], isPossible = true) => {
  const history = {
    Changes: [null, ...own, ...later] as (Change | null)[],
    OwnRanges: [{ Position: 1, Length: own.length }],
    UndoOwnPoint: () => {
      const step = history.OwnRanges.pop();
      if (!step || !isPossible) return [];
      for (const each of own) each.SetReverted(true);
      const counterpart = own.map(({ nActionType = 0 }) => change(nActionType));
      history.Changes.push(...counterpart);
      return counterpart;
    },
  };
  countUndoneInPairs({
    AscCommon: { CollaborativeEditing: { CoHistory: history } },
    AscCommonExcel: { g_oUndoRedoWorksheet: SHEET },
    AscCH: Object.fromEntries([
      ...MOVES.map((name, index) => [`historyitem_Worksheet_${name}`, ADD_ROWS + index]),
      ...SHIFTS.map((side, index) => [`historyitem_Worksheet_ShiftCells${side}`, 20 + index]),
    ]),
  } as unknown as UndoAgainWindow);
  const undo = () => history.UndoOwnPoint() as Change[];
  return { history, undo };
};
const reverted = (changes: Change[]) => changes.map((each) => each.IsReverted());

describe("a step taken back", () => {
  it("does not count for the next one, and neither does its counterpart", () => {
    const own = [rowAdded(), change(ROW_HEIGHT)];
    const counterpart = start(own).undo();
    expect(reverted(own)).toEqual([true, true]);
    expect(reverted(counterpart)).toEqual([true, true]);
  });

  it("counts together with its counterpart when someone has moved cells on its sheet in between", () => {
    const own = [rowAdded()];
    const counterpart = start(own, [null, rowAdded()]).undo();
    expect(reverted(own)).toEqual([false]);
    expect(reverted(counterpart)).toEqual([false]);
  });

  it.each([
    { what: "only changed something else", between: change(ROW_HEIGHT) },
    { what: "changed something that is no sheet", between: change(ADD_ROWS, { oClass: { name: "Zelle" } }) },
    { what: "moved cells on another sheet", between: change(ADD_ROWS, { nSheetId: "2" }) },
  ])("does not count when someone has $what", ({ between }) => {
    const own = [rowAdded()];
    const counterpart = start(own, [between]).undo();
    expect(reverted([...own, ...counterpart])).toEqual([true, true]);
  });

  it("does not count when the move in between has been taken back itself", () => {
    const own = [rowAdded()];
    const between = rowAdded();
    between.SetReverted(true);
    expect(reverted(start(own, [between]).undo())).toEqual([true]);
  });
});

it("leaves everything as it is when nothing could be taken back", () => {
  const own = [rowAdded()];
  const { history, undo } = start(own, [rowAdded()], false);
  expect(undo()).toEqual([]);
  expect(reverted(own)).toEqual([false]);
  expect(history.Changes).toHaveLength(3);
});
