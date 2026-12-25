import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepEntryWhileDisconnected } from "../src/cell-entry";
import { FORMULA_INPUT_ID } from "../src/cell-focus";
import type { CellEngineApi, CellWindow } from "../src/engine-types";

/** Die Engine, so weit es das Verlassen einer Zelle angeht (sdkjs cell/view/CellEditorView.js, common/apiBase.js). */
const engine = () => {
  document.body.innerHTML = `<textarea id="${FORMULA_INPUT_ID}"></textarea>`;
  const listeners: Record<string, () => void> = {};
  const now = { isConnected: true };
  const close = vi.fn((_saveValue?: boolean, callback?: (isClosed: boolean) => void) => {
    callback?.(true);
    return true;
  });
  const cellEditor = { undoList: [] as unknown[], close };
  const api = {
    wb: { cellEditor },
    canEdit: () => now.isConnected,
    canUndoRedoByRestrictions: () => now.isConnected,
    asc_getCellEditMode: () => true,
    asc_closeCellEditor: () => cellEditor.close(true),
    asc_registerCallback: (name: string, listener: () => void) => {
      listeners[name] = listener;
    },
  } as unknown as CellEngineApi;
  keepEntryWhileDisconnected(window as unknown as CellWindow, api);
  listeners.asc_onDocumentContentReady?.();
  const connect = (isConnected: boolean) => {
    now.isConnected = isConnected;
    listeners.asc_onChangeRestrictions?.();
  };
  return { cellEditor, close, connect };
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

  it("keeps the cell open without a connection, and closes it once it is back", () => {
    cell.connect(false);
    const isClosed = vi.fn();
    expect(cell.cellEditor.close(true, isClosed)).toBe(false);
    expect(isClosed).toHaveBeenCalledWith(false);
    expect(cell.close).not.toHaveBeenCalled();
    cell.connect(true);
    expect(cell.close).toHaveBeenCalledOnce();
  });

  it("leaves the cell open if a key was pressed since", () => {
    cell.connect(false);
    cell.cellEditor.close(true);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    cell.connect(true);
    expect(cell.close).not.toHaveBeenCalled();
  });

  it("drops the entry with Escape, and leaves a cell that was only opened", () => {
    cell.connect(false);
    cell.cellEditor.close(true);
    expect(cell.cellEditor.close(false)).toBe(true);
    cell.cellEditor.undoList.length = 0;
    expect(cell.cellEditor.close(true)).toBe(true);
    cell.connect(true);
    expect(cell.close).toHaveBeenCalledTimes(2);
  });

  it("counts text that only the formula bar holds", () => {
    cell.cellEditor.undoList.length = 0;
    cell.connect(false);
    document.querySelector("textarea")?.dispatchEvent(new Event("input"));
    expect(cell.cellEditor.close(true)).toBe(false);
    expect(cell.close).not.toHaveBeenCalled();
  });
});
