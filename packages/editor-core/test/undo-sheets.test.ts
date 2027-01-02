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
