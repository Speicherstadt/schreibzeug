import { describe, expect, it } from "vitest";
import { type UndoSheetsWindow, undoOnOwnSheet } from "../src/undo-sheets";

const CLASSES = [
  "UndoRedoCell",
  "UndoRedoWoorksheet",
  "UndoRedoRowCol",
  "UndoRedoComment",
  "UndoRedoAutoFilters",
  "CChangesDrawingsObjectNoId",
];

/** Wie cell/model/UndoRedo.js: rückt jede Zelle nach, gleich auf welchem Blatt die spätere Änderung war. */
const openSheetEditor = () => {
  const classes: Record<string, unknown> = {};
  for (const name of CLASSES)
    classes[name] = class {
      step = 1;
      CommuteRelated(undone: { row: number }, later: { removes?: boolean }) {
        undone.row += this.step;
        return !later.removes;
      }
    };
  undoOnOwnSheet({ AscCommonExcel: classes, AscDFH: classes } as unknown as UndoSheetsWindow);
  return (name: string, undone: { nSheetId?: string | null; row: number }, later: object): boolean => {
    const Class = classes[name] as new () => {
      CommuteRelated(undone: object, later: object): boolean;
    };
    return new Class().CommuteRelated(undone, later);
  };
};

describe.each(CLASSES)("undoing a change of %s", (name) => {
  it("stays where it is when something changes on another sheet", () => {
    const undone = { nSheetId: "1", row: 4 };
    expect(openSheetEditor()(name, undone, { nSheetId: "2" })).toBe(true);
    expect(undone.row).toBe(4);
  });

  it("is kept when its place is removed on another sheet", () => {
    expect(openSheetEditor()(name, { nSheetId: "1", row: 4 }, { nSheetId: "2", removes: true })).toBe(true);
  });

  it("follows a change on its own sheet, and is dropped when its place is gone", () => {
    const follow = openSheetEditor();
    const undone = { nSheetId: "1", row: 4 };
    expect(follow(name, undone, { nSheetId: "1" })).toBe(true);
    expect(undone.row).toBe(5);
    expect(follow(name, undone, { nSheetId: "1", removes: true })).toBe(false);
  });

  it("leaves a change that names no sheet to the engine", () => {
    const follow = openSheetEditor();
    const undone = { nSheetId: "1", row: 4 };
    follow(name, undone, { nSheetId: null });
    follow(name, undone, {});
    expect(undone.row).toBe(6);
    const everywhere = { nSheetId: null, row: 4 };
    follow(name, everywhere, { nSheetId: "2" });
    expect(everywhere.row).toBe(5);
  });
});

/** Beide nennen ihr Blatt nicht in `nSheetId` (cell/model/History.js `Create_NewPoint`, DrawingsChanges.js). */
describe.each([
  { what: "the selection", name: "UndoRedoCell", place: { oData: { Point: { RedoSheetId: "1" } } } },
  {
    what: "a chart",
    name: "CChangesDrawingsObjectNoId",
    place: { oClass: { Class: { worksheet: { Id: "1" } } } },
  },
])("undoing where $what was", ({ name, place }) => {
  it("follows a change on its own sheet only", () => {
    const follow = openSheetEditor();
    const undone = { nSheetId: null, ...place, row: 4 };
    follow(name, undone, { nSheetId: "2" });
    expect(undone.row).toBe(4);
    follow(name, undone, { nSheetId: "1" });
    expect(undone.row).toBe(5);
  });
});

/** Ausschneiden und auf einem anderen Blatt einfügen: Das Ziel steht nur in `sheetIdTo` (cell/model/Workbook.js `_moveCells`). */
describe("undoing after someone cut cells and pasted them on another sheet", () => {
  const A5 = { r1: 4, c1: 0, r2: 4, c2: 0 };
  const B6 = { r1: 5, c1: 1, r2: 5, c2: 1 };
  const moveTo = (sheetIdTo: string) => ({ nSheetId: "1", oData: { from: A5, to: B6, sheetIdTo } });
  const cell = (nRow: number, nCol: number) => ({ nSheetId: "1", oData: { nRow, nCol }, row: nRow });

  it("drops the change of a cell that is gone, instead of writing into another one on its old sheet", () => {
    const undone = cell(4, 0);
    expect(openSheetEditor()("UndoRedoCell", undone, moveTo("2"))).toBe(false);
    expect(undone.row).toBe(4);
  });

  it.each([cell(3, 0), cell(5, 0), cell(4, 1)])("leaves a cell beside them where it is (%o)", (undone) => {
    expect(openSheetEditor()("UndoRedoCell", undone, moveTo("2"))).toBe(true);
    expect(undone.row).toBe(undone.oData.nRow);
  });

  it("leaves what is no cell where it is, such as a chart", () => {
    const chart = { nSheetId: null, oClass: { Class: { worksheet: { Id: "1" } } }, row: 4 };
    expect(openSheetEditor()("CChangesDrawingsObjectNoId", chart, moveTo("2"))).toBe(true);
    expect(chart.row).toBe(4);
  });

  const A5B5 = { ...A5, c2: 1 };
  const cutBoth = { nSheetId: "1", oData: { from: A5B5, to: { ...B6, c2: 2 }, sheetIdTo: "2" } };

  /** Sonst überschreibt das Zurückschieben leerer Zellen, was inzwischen an ihrem alten Platz steht. */
  it.each([
    {
      what: "cells moved there before",
      oData: { from: A5B5, to: { r1: 0, c1: 0, r2: 0, c2: 1 }, sheetIdTo: "1" },
    },
    { what: "a sort", oData: { bbox: A5B5 } },
  ])("drops $what when all its cells are gone", ({ oData }) => {
    const undone = { nSheetId: "1", oData, row: 4 };
    expect(openSheetEditor()("UndoRedoWoorksheet", undone, cutBoth)).toBe(false);
  });

  const C3 = { r1: 2, c1: 2, r2: 2, c2: 2 };
  const A1 = { r1: 0, c1: 0, r2: 0, c2: 0 };
  const cutA1 = { nSheetId: "1", oData: { from: A1, to: B6, sheetIdTo: "2" } };

  /** Nur der Platz verschobener Zellen zählt. „Kein Bereich“ heißt in der Engine `UndoRedoData_BBox(null)`. */
  it.each([
    { what: "a merge or a link", oData: { from: C3, to: { r1: null, c1: null, r2: null, c2: null } } },
    { what: "frozen panes", oData: { from: C3, to: A1 } },
    { what: "cells moved away from there before", oData: { from: C3, to: A1, sheetIdTo: "1" } },
  ])("still takes back $what elsewhere", ({ oData }) => {
    const undone = { nSheetId: "1", oData, row: 2 };
    expect(openSheetEditor()("UndoRedoWoorksheet", undone, cutA1)).toBe(true);
  });

  it("keeps a sort that reaches beyond them", () => {
    const undone = { nSheetId: "1", oData: { bbox: { ...A5B5, r2: 9 } }, row: 4 };
    expect(openSheetEditor()("UndoRedoWoorksheet", undone, cutBoth)).toBe(true);
  });

  it("keeps a comment on the whole workbook: it names no sheet and the first cell", () => {
    const undone = { nSheetId: null, oData: { nRow: 4, nCol: 0 }, row: 4 };
    expect(openSheetEditor()("UndoRedoComment", undone, moveTo("2"))).toBe(true);
  });

  it("still follows cells moved on their own sheet", () => {
    const undone = cell(4, 0);
    expect(openSheetEditor()("UndoRedoCell", undone, moveTo("1"))).toBe(true);
    expect(undone.row).toBe(5);
  });
});
