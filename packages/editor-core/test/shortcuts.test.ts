import { describe, expect, it } from "vitest";
import type { CellWindow, SlideWindow } from "../src/engine-types";
import type { PdfWindow } from "../src/pdf-types";
import { removePdfShortcuts, restCellShortcuts, restSlideShortcuts } from "../src/shortcuts";

/** Tastentabelle wie in common/apiBase.js: `getShortcut` gibt zu einer Taste die Aktion, sonst 0. */
const shortcutTable = (keys: Record<string, number>) => {
  const table = new Map(Object.entries(keys));
  return {
    asc_removeShortcuts: (_keys: null, actions: number[]) => {
      for (const [key, action] of table) if (actions.includes(action)) table.delete(key);
    },
    getShortcut: (event: unknown) => table.get(event as string) ?? 0,
  };
};

/** Eine Tabelle, deren Engine Änderungen annimmt oder, auch erst später, nur zeigt. */
const editorTable = (keys: Record<string, number>) => {
  const mode = { editable: true };
  return { mode, api: { ...shortcutTable(keys), canEdit: () => mode.editable } };
};

describe("shortcuts of a presentation", () => {
  const Asc = { c_oAscPresentationShortcutType: { EuroSign: 114, CenterPara: 113 } } as SlideWindow["Asc"];
  const keys = { "Strg+B": 82, "Strg+E": 113, "Strg+Alt+E": 114 };

  it("lose the two that write without asking as long as it is only shown", () => {
    const { api, mode } = editorTable(keys);
    restSlideShortcuts(api, Asc);
    const actions = () => Object.keys(keys).map((key) => api.getShortcut(key));
    expect(actions()).toEqual([82, 113, 114]);
    mode.editable = false;
    expect(actions()).toEqual([82, 0, 0]);
  });
});

describe("shortcuts of a spreadsheet", () => {
  const Asc = {
    c_oAscSpreadsheetShortcutType: { RecalculateAll: 137, RecalculateActiveSheet: 138 },
  } as CellWindow["Asc"];
  const keys = { "Strg+B": 20, F9: 137, "Umschalt+F9": 138 };

  it("do not recalculate as long as it is only shown", () => {
    const { api, mode } = editorTable(keys);
    restCellShortcuts(api, Asc);
    const actions = () => Object.keys(keys).map((key) => api.getShortcut(key));
    expect(actions()).toEqual([20, 137, 138]);
    mode.editable = false;
    expect(actions()).toEqual([20, 0, 0]);
  });
});

describe("shortcuts of a PDF", () => {
  const actions = {
    Bold: 1,
    Italic: 2,
    Underline: 3,
    Strikeout: 4,
    Superscript: 5,
    Subscript: 6,
    IncreaseFontSize: 7,
    DecreaseFontSize: 8,
    LeftPara: 9,
    CenterPara: 10,
    RightPara: 11,
    JustifyPara: 12,
    InsertEquation: 13,
    Indent: 14,
    UnIndent: 15,
  };
  const Asc = { c_oAscDocumentShortcutType: actions } as PdfWindow["Asc"];
  const UNDO = 53;
  const field = { IsForm: () => true };
  const textBox = { IsForm: () => false };

  const pdf = () => {
    const controller = { selectedObjects: [textBox] };
    const api = {
      ...shortcutTable({ ...actions, Undo: UNDO }),
      getPDFDoc: () => ({ GetController: () => controller }),
    };
    removePdfShortcuts(api, Asc);
    return { api, controller };
  };

  it("never put a formula or an indent on a page", () => {
    const { api } = pdf();
    expect(["InsertEquation", "Indent", "UnIndent"].map(api.getShortcut)).toEqual([0, 0, 0]);
  });

  it("format the text of a note, and rest in a form field", () => {
    const { api, controller } = pdf();
    expect(["Bold", "CenterPara", "Undo"].map(api.getShortcut)).toEqual([1, 10, UNDO]);
    controller.selectedObjects = [field];
    expect(["Bold", "JustifyPara", "Superscript", "Undo"].map(api.getShortcut)).toEqual([0, 0, 0, UNDO]);
    controller.selectedObjects = [];
    expect(api.getShortcut("Bold")).toBe(1);
  });
});
