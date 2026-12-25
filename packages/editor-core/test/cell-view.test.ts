import { describe, expect, it } from "vitest";
import {
  cellContextMenuAt,
  cellPrintCommands,
  createCellSearchCommands,
  createCellViewCommands,
  sheetText,
  toCellContextMenuRequest,
} from "../src/cell-view";
import type { CellEngineApi, CellWindow } from "../src/engine-types";

/** A spreadsheet API that records calls, with the zoom it was last set to. */
const fakeApi = (zoom = 1) => {
  const calls: unknown[][] = [];
  let current = zoom;
  /** Records a call and answers with `result`. */
  const record =
    <T>(name: string, result: T) =>
    (...args: unknown[]) => {
      calls.push([name, ...args.map((arg) => (arg as { values?: unknown })?.values ?? arg)]);
      return result;
    };
  const api = {
    asc_Copy: record("asc_Copy", true),
    asc_Cut: record("asc_Cut", true),
    asc_Paste: record("asc_Paste", false),
    asc_getZoom: () => current,
    asc_setZoom: (value: number) => {
      calls.push(["asc_setZoom", value]);
      current = value;
    },
    asc_closeCellEditor: record("asc_closeCellEditor", undefined),
    asc_findText: record("asc_findText", 2),
    asc_replaceText: (options: { values: Record<string, unknown> }) =>
      calls.push(["asc_replaceText", options.values]),
    asc_selectSearchingResults: (show: boolean) => calls.push(["asc_selectSearchingResults", show]),
    wb: {
      calcPagesPrint: () => "pages",
      printSheets: (pages: unknown) => {
        calls.push(["printSheets", pages]);
        return { DocumentRenderer: { Memory: { GetData: () => new Uint8Array([9]) } } };
      },
    },
  };
  return { api: api as unknown as CellEngineApi, calls };
};

/** cell/utils/utils.js asc_CFindOptions, recording what was set. */
const FindOptions = function FindOptions() {
  const values: Record<string, unknown> = {};
  const setter = (name: string) => (value: unknown) => {
    values[name] = value;
  };
  return {
    values,
    asc_setFindWhat: setter("findWhat"),
    asc_setScanForward: setter("scanForward"),
    asc_setIsMatchCase: setter("matchCase"),
    asc_setIsWholeCell: setter("wholeCell"),
    asc_setLookIn: setter("lookIn"),
    asc_setReplaceWith: setter("replaceWith"),
    asc_setIsReplaceAll: setter("replaceAll"),
  };
};
const win = {
  Asc: {
    asc_CFindOptions: FindOptions,
    c_oAscFindLookIn: { Formulas: 1, Value: 2 },
    Range: function Range(...cells: number[]) {
      return { cells };
    },
  },
} as unknown as CellWindow;

describe("spreadsheet view commands", () => {
  it("steps the zoom through fixed percentages, as a factor", () => {
    const { api, calls } = fakeApi(1);
    const view = createCellViewCommands(api, { focus: () => {}, navigator: {}, AscCommon: {} });
    view.zoomIn();
    expect(calls.at(-1)).toEqual(["asc_setZoom", 1.25]);
    view.zoomOut();
    view.zoomOut();
    expect(calls.at(-1)).toEqual(["asc_setZoom", 0.75]);
    view.setZoom(150);
    expect(calls.at(-1)).toEqual(["asc_setZoom", 1.5]);
    expect(view.fitWidth).toBeNull();
  });

  it("reports when the browser refused the clipboard", () => {
    const view = createCellViewCommands(fakeApi().api, { focus: () => {}, navigator: {}, AscCommon: {} });
    expect(view.clipboard("copy")).toBe(true);
    expect(view.clipboard("paste")).toBe(false);
  });
});

describe("spreadsheet search", () => {
  it("searches values in the active sheet, after closing the cell being typed into", () => {
    const { api, calls } = fakeApi();
    const search = createCellSearchCommands(api, win, () => {});
    expect(search.find({ text: "Preis", matchCase: false, wholeWords: true }, false)).toBe(2);
    expect(calls.at(-3)).toEqual(["asc_closeCellEditor"]);
    expect(calls.at(-2)).toEqual(["asc_selectSearchingResults", true]);
    expect(calls.at(-1)).toEqual([
      "asc_findText",
      { findWhat: "Preis", matchCase: false, wholeCell: true, lookIn: 2, scanForward: false },
    ]);
  });

  it("marks and scrolls to a match, but selects nothing, while a cell has to stay open", () => {
    const { api, calls } = fakeApi();
    const note =
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push([name, ...args]);
    const matches = { Count: 3, Elements: { 1: { col: 2, row: 40 } }, SetCurrent: note("SetCurrent") };
    Object.assign(api, { asc_closeCellEditor: () => false });
    Object.assign(api.wb, {
      Search: () => matches,
      GetSearchElementId: (isNext: boolean) => (isNext ? 1 : null),
      getWorksheet: () => ({ _scrollToRange: note("_scrollToRange") }),
      cellEditor: { move: note("move") },
    });
    const search = createCellSearchCommands(api, win, () => {});
    expect(search.find({ text: "Preis", matchCase: false, wholeWords: false }, true)).toBe(3);
    expect(calls).toEqual([
      ["asc_selectSearchingResults", true],
      ["SetCurrent", 1],
      ["_scrollToRange", { cells: [2, 40, 2, 40] }],
      ["move"],
    ]);
  });

  it("replaces one or all", () => {
    const { api, calls } = fakeApi();
    const search = createCellSearchCommands(api, win, () => {});
    search.replaceAll({ text: "alt", matchCase: true, wholeWords: false }, "neu");
    expect(calls.at(-1)).toEqual([
      "asc_replaceText",
      { findWhat: "alt", matchCase: true, wholeCell: false, lookIn: 2, replaceWith: "neu", replaceAll: true },
    ]);
  });
});

describe("spreadsheet context menu and print", () => {
  it("places the menu where the mouse was in the frame", () => {
    expect(toCellContextMenuRequest({ clientX: 40, clientY: 70 })).toEqual({ x: 40, y: 70, area: "body" });
    expect(toCellContextMenuRequest(undefined)).toBeNull();
  });

  it("has no place for it when a key opened it", () => {
    expect(toCellContextMenuRequest({})).toBeNull();
  });

  describe("opened with a key", () => {
    const grid = { left: 5, top: 7, width: 800, height: 400 };
    /** Ein Blatt, das 300 Pixel nach unten gerollt ist; die Zellen beginnen bei 50 und 40. */
    const sheet = (frozenHeight: number, frozenWidth: number, scrolledX: number, rightToLeft: boolean) => ({
      getRightToLeft: () => rightToLeft,
      cellsLeft: 50,
      cellsTop: 40,
      getFrozenPaneOffset: () => ({ offsetX: frozenWidth, offsetY: frozenHeight }),
      objectRender: { getScrollOffset: () => ({ getX: () => 50 - scrolledX, getY: () => -260 }) },
    });
    const menuAt = (
      x: number,
      y: number,
      width: number,
      height: number,
      { pixelRatio = 1, frozenHeight = 0, frozenWidth = 0, scrolledX = 0, rightToLeft = false } = {},
    ) =>
      cellContextMenuAt(
        {
          asc_getActiveCellCoord: () => ({
            asc_getX: () => x,
            asc_getY: () => y,
            asc_getWidth: () => width,
            asc_getHeight: () => height,
          }),
          wb: { getWorksheet: () => sheet(frozenHeight, frozenWidth, scrolledX, rightToLeft) },
        },
        grid,
        pixelRatio,
      );

    it("is below the active cell, whatever the device pixels", () => {
      expect(menuAt(30, 40, 80, 20)).toEqual({ x: 35, y: 67, area: "body" });
      expect(menuAt(30, 40, 80, 20, { pixelRatio: 2 })).toEqual({ x: 35, y: 67, area: "body" });
    });

    it("is at a chosen object, whose place the engine gives in device pixels", () => {
      expect(menuAt(300, 200, 0, 0, { pixelRatio: 2 })).toEqual({ x: 155, y: 107, area: "body" });
    });

    it("is at a chosen object in the frozen rows, which the engine counts as scrolled away", () => {
      expect(menuAt(300, -260, 0, 0, { pixelRatio: 2, frozenHeight: 80 })).toEqual({
        x: 155,
        y: 27,
        area: "body",
      });
      // Ohne Fixierung ist dasselbe Objekt wirklich weggerollt.
      expect(menuAt(300, -260, 0, 0, { pixelRatio: 2 })).toEqual({ x: 405, y: 207, area: "body" });
    });

    it("is at a chosen object in the frozen columns, which the engine counts as scrolled away", () => {
      // Das Objekt liegt 30 Pixel neben der Ecke, das Blatt ist 500 Pixel nach rechts gerollt.
      expect(menuAt(-420, 200, 0, 0, { frozenWidth: 90, scrolledX: 500 })).toEqual({
        x: 85,
        y: 207,
        area: "body",
      });
    });

    it("leaves the place to the engine beside frozen columns on a sheet from right to left", () => {
      // Dort sind die Spalten rechts fixiert; links stehen die, die mitrollen.
      expect(menuAt(120, 200, 0, 0, { frozenWidth: 90, scrolledX: -100, rightToLeft: true })).toEqual({
        x: 125,
        y: 207,
        area: "body",
      });
    });

    it("stays at a chosen object beside the frozen columns", () => {
      // 420 Pixel neben der Ecke, 300 gerollt: 170 im Gitter, neben den 90 fixierten Pixeln.
      expect(menuAt(170, 200, 0, 0, { frozenWidth: 90, scrolledX: 300 })).toEqual({
        x: 175,
        y: 207,
        area: "body",
      });
    });

    it("stays at a chosen object below the frozen rows", () => {
      // 420 Pixel unter der Ecke, 300 gerollt: 160 im Gitter, unter den 80 fixierten Pixeln.
      expect(menuAt(100, 160, 0, 0, { frozenHeight: 80 })).toEqual({ x: 105, y: 167, area: "body" });
    });

    it("is in the middle of the grid when the cell is out of view", () => {
      const middle = { x: 405, y: 207, area: "body" };
      expect(menuAt(30, -3097, 80, 20)).toEqual(middle);
      expect(menuAt(30, 900, 80, 20)).toEqual(middle);
      expect(menuAt(-200, 40, 80, 20)).toEqual(middle);
    });
  });

  it("draws the pages a print would have", () => {
    const { api, calls } = fakeApi();
    expect([...cellPrintCommands(api)]).toEqual([9]);
    expect(calls).toContainEqual(["printSheets", "pages"]);
  });
});

describe("the sheet's text", () => {
  const withText = (text: string | string[][]) =>
    ({
      getJsApi: () => ({ GetActiveSheet: () => ({ GetUsedRange: () => ({ GetText: () => text }) }) }),
    }) as unknown as CellEngineApi;

  it("is the used range's values row by row, also for a single cell", () => {
    expect(
      sheetText(
        withText([
          ["a", "b"],
          ["1,5", ""],
        ]),
      ),
    ).toEqual([
      ["a", "b"],
      ["1,5", ""],
    ]);
    expect(sheetText(withText("allein"))).toEqual([["allein"]]);
  });
});
