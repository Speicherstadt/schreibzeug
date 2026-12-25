import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepEntryWhileDisconnected } from "../src/cell-entry";
import { FORMULA_INPUT_ID } from "../src/cell-focus";
import type { CellEngineApi, CellWindow } from "../src/engine-types";

/** Die Engine, so weit es das Verlassen einer Zelle angeht (sdkjs cell/view/CellEditorView.js, common/apiBase.js). */
const engine = () => {
  document.body.innerHTML = `<textarea id="${FORMULA_INPUT_ID}"></textarea>`;
  const listeners: Record<string, () => void> = {};
  const now = { isConnected: true, isViewMode: false };
  const close = vi.fn((_saveValue?: boolean, callback?: (isClosed: boolean) => void) => {
    callback?.(true);
    return true;
  });
  const input = document.querySelector("textarea");
  const cellEditor = {
    undoList: [] as unknown[],
    loadFonts: false,
    input,
    close,
    getText: () => "eins zwei",
    textRender: { getEndOfText: () => 9 },
    replaceText: vi.fn(),
  };
  const api = {
    wb: { cellEditor },
    canEdit: () => now.isConnected,
    canUndoRedoByRestrictions: () => now.isConnected && !now.isViewMode,
    getViewMode: () => now.isViewMode,
    asc_getCellEditMode: () => true,
    asc_registerCallback: (name: string, listener: () => void) => {
      listeners[name] = listener;
    },
  } as unknown as CellEngineApi;
  const check_KeyboardEvent = vi.fn();
  const win = Object.assign(window, { AscCommon: { check_KeyboardEvent } });
  const stayInCell = keepEntryWhileDisconnected(win as unknown as CellWindow, api);
  listeners.asc_onDocumentContentReady?.();
  const connect = (isConnected: boolean) => {
    now.isConnected = isConnected;
    listeners.asc_onChangeRestrictions?.();
  };
  /** Drückt eine Taste; verlässt sie die Zelle, gibt die Engine dabei mit, wie es danach weitergeht. */
  const press = (key: string, leaves = false) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    const moveOn = vi.fn();
    if (leaves) cellEditor.close(true, moveOn);
    return { event, moveOn };
  };
  return { cellEditor, close, connect, press, now, check_KeyboardEvent, stayInCell };
};

describe("keepEntryWhileDisconnected", () => {
  let cell: ReturnType<typeof engine>;
  beforeEach(() => {
    cell = engine();
    cell.cellEditor.undoList.push("eins");
  });

  it("closes a cell as the engine does while there is a connection", () => {
    expect(cell.cellEditor.close(true)).toBe(true);
    expect(cell.close).toHaveBeenCalledOnce();
  });

  it("keeps the cell open without a connection, and once it is back moves on with the same key", () => {
    cell.connect(false);
    const { event, moveOn } = cell.press("Tab", true);
    expect(moveOn).toHaveBeenLastCalledWith(false);
    expect(event.defaultPrevented).toBe(true);
    expect(cell.close).not.toHaveBeenCalled();
    cell.press("Control");
    cell.connect(true);
    expect(cell.check_KeyboardEvent).toHaveBeenCalledWith(event);
    expect(moveOn).toHaveBeenLastCalledWith(true);
  });

  it("leaves the cell open after a click, or if a key was pressed since", () => {
    cell.connect(false);
    expect(cell.cellEditor.close(true)).toBe(false);
    cell.connect(true);
    cell.connect(false);
    cell.press("Enter", true);
    cell.press("a");
    cell.connect(true);
    expect(cell.close).not.toHaveBeenCalled();
  });

  it("leaves the cell open after Enter if its context menu followed", () => {
    cell.connect(false);
    cell.press("Enter", true);
    cell.stayInCell();
    cell.connect(true);
    expect(cell.close).not.toHaveBeenCalled();
  });

  it("leaves the cell open after a click into the text itself, which ends nothing in the engine", () => {
    cell.connect(false);
    cell.press("Enter", true);
    document.querySelector("textarea")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    cell.connect(true);
    expect(cell.close).not.toHaveBeenCalled();
  });

  it("leaves the cell open after Enter if a click elsewhere or an on-screen keyboard followed", () => {
    cell.connect(false);
    cell.press("Enter", true);
    expect(cell.cellEditor.close(true)).toBe(false);
    cell.connect(true);
    cell.connect(false);
    cell.press("Enter", true);
    document.querySelector("textarea")?.dispatchEvent(new Event("beforeinput", { bubbles: true }));
    cell.connect(true);
    expect(cell.close).not.toHaveBeenCalled();
  });

  it("waits until the engine has read the text", () => {
    vi.useFakeTimers();
    try {
      cell.connect(false);
      cell.press("Enter", true);
      cell.cellEditor.loadFonts = true;
      cell.connect(true);
      vi.advanceTimersByTime(1_000);
      expect(cell.close).not.toHaveBeenCalled();
      cell.cellEditor.loadFonts = false;
      vi.advanceTimersByTime(1_000);
      expect(cell.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not hold a cell once editing is over for good", () => {
    cell.now.isViewMode = true;
    expect(cell.cellEditor.close(true)).toBe(true);
  });

  it("drops the entry with Escape, and leaves a cell that was only opened", () => {
    cell.connect(false);
    cell.cellEditor.close(true);
    expect(cell.cellEditor.close(false)).toBe(true);
    cell.cellEditor.undoList.length = 0;
    expect(cell.cellEditor.close(true)).toBe(true);
    expect(cell.close).toHaveBeenCalledTimes(2);
  });

  it("counts text that only the formula bar holds", () => {
    cell.cellEditor.undoList.length = 0;
    cell.connect(false);
    document.querySelector("textarea")?.dispatchEvent(new Event("input"));
    expect(cell.cellEditor.close(true)).toBe(false);
    expect(cell.close).not.toHaveBeenCalled();
  });

  it("takes text from the formula bar that still waits for its font, before the cell closes", () => {
    const { cellEditor, close } = cell;
    cellEditor.loadFonts = true;
    document.querySelector("textarea")?.setRangeText("eins zwei 漢字");
    cellEditor.close(true);
    expect(cellEditor.replaceText).toHaveBeenCalledExactlyOnceWith(0, 9, "eins zwei 漢字");
    expect(cellEditor.replaceText).toHaveBeenCalledBefore(close);
  });

  it("does not replace a text that is the same in the bar: single characters would lose their formatting", () => {
    // Die Schrift kann noch für die Zelle davor laden; in der Leiste ist hier nichts getippt.
    cell.cellEditor.loadFonts = true;
    document.querySelector("textarea")?.setRangeText("eins zwei");
    cell.cellEditor.close(true);
    expect(cell.cellEditor.replaceText).not.toHaveBeenCalled();
    expect(cell.close).toHaveBeenCalledOnce();
  });

  it("leaves the text to the engine when no font is loading", () => {
    document.querySelector("textarea")?.setRangeText("anders");
    cell.cellEditor.close(true);
    expect(cell.cellEditor.replaceText).not.toHaveBeenCalled();
    expect(cell.close).toHaveBeenCalledOnce();
  });
});
