import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSheetCommands } from "../src/cell-commands";
import { initialSheetState, type SheetState } from "../src/cell-state";
import type { CellEngineApi } from "../src/engine-types";

type Answer = (isGranted: boolean) => void;

/**
 * Eine Mappe mit „Preise“ (gezeigt) und „Archiv“, zu zweit. `locked`: Jemand anderes hält eine Sperre; die Engine kennt
 * sie (`isKnown`) oder erst das Relay. Die Befehle fragen danach wie in sdkjs cell/api.js.
 */
const together = (names = ["Preise", "Archiv"], hidden: string[] = []) => {
  const calls: unknown[][] = [];
  const pending: Answer[] = [];
  const state = { locked: false, unapplied: false, busy: false, isProtected: false, isSlow: false };
  const sheets = { current: names.map((name) => ({ id: name, name, hidden: hidden.includes(name) })) };
  const editing = {
    lock: (_wanted: object[], answer?: Answer) => {
      if (state.isSlow && answer) pending.push(answer);
      else answer?.(!state.locked);
      return !state.locked;
    },
    getLockIntersection: () => (state.unapplied ? {} : false),
  };
  const { lock } = editing;
  const asking =
    (name: string) =>
    (...args: unknown[]) => {
      if (state.busy || state.isProtected) return false;
      editing.lock([{}], (isGranted) => isGranted && calls.push([name, ...args]));
      return true;
    };
  const api = {
    collaborativeEditing: editing,
    asc_closeCellEditor: vi.fn(),
    asc_isProtectedWorkbook: () => state.isProtected,
    asc_addWorksheet: asking("add"),
    asc_renameWorksheet: asking("rename"),
    asc_deleteWorksheet: asking("delete"),
  } as unknown as CellEngineApi;
  const getState = (): SheetState => ({ ...initialSheetState, sheets: sheets.current, activeSheet: 0 });
  return { calls, pending, state, sheets, editing, lock, api, commands: createSheetCommands(api, getState) };
};

describe("the commands for sheets", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("adds, renames and deletes at once when no sheet is locked, and leaves the engine's lock as it was", async () => {
    const { calls, commands, editing, lock } = together();
    await expect(commands.add()).resolves.toBe("done");
    await expect(commands.rename(" Ausgaben ")).resolves.toBe("done");
    await expect(commands.remove()).resolves.toBe("done");
    expect(calls).toEqual([
      ["add", "Tabelle1"],
      ["rename", "Ausgaben", "Preise"],
      ["delete", [0]],
    ]);
    expect(editing.lock).toBe(lock);
  });

  it("does not ask for a name that is not allowed, nor for the one the sheet has", async () => {
    const { calls, commands } = together();
    await expect(commands.rename("Archiv")).resolves.toBe("invalid");
    await expect(commands.rename("Q1/Q2")).resolves.toBe("invalid");
    await expect(commands.rename("Preise")).resolves.toBe("done");
    expect(calls).toEqual([]);
  });

  it("does not delete the last visible sheet", async () => {
    const { calls, commands } = together(["Preise", "Versteckt"], ["Versteckt"]);
    await expect(commands.remove()).resolves.toBe("invalid");
    expect(calls).toEqual([]);
  });

  it.each([
    ["another person holds a sheet", "locked"],
    ["another person's change is not applied yet", "unapplied"],
    ["the engine still waits for another answer", "busy"],
  ] as const)("tries again while %s", async (_when, reason) => {
    const { calls, commands, state } = together();
    state[reason] = true;
    const added = commands.add();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toEqual([]);
    state[reason] = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(added).resolves.toBe("done");
    expect(calls).toEqual([["add", "Tabelle1"]]);
  });

  it("looks at the sheets anew with every try", async () => {
    const { calls, commands, sheets, state } = together();
    state.locked = true;
    const added = commands.add();
    const renamed = commands.rename("Ausgaben");
    const deleted = commands.remove();
    await vi.advanceTimersByTimeAsync(500);
    // Inzwischen hat die andere Person ein Blatt davor eingefügt und eines „Ausgaben“ genannt.
    sheets.current = ["Tabelle1", "Preise", "Ausgaben"].map((name) => ({ id: name, name, hidden: false }));
    state.locked = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(Promise.all([added, renamed, deleted])).resolves.toEqual(["done", "invalid", "done"]);
    expect(calls).toEqual([
      ["add", "Tabelle2"],
      ["delete", [1]],
    ]);
  });

  it("neither renames nor deletes another sheet when the other person has deleted this one", async () => {
    const { calls, commands, sheets, state } = together(["Preise", "Archiv", "Notizen"]);
    state.locked = true;
    const renamed = commands.rename("Ausgaben");
    const deleted = commands.remove();
    await vi.advanceTimersByTimeAsync(500);
    sheets.current = sheets.current.slice(1);
    state.locked = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(Promise.all([renamed, deleted])).resolves.toEqual(["invalid", "done"]);
    expect(calls).toEqual([]);
  });

  it("gives up after ten seconds, and a late yes changes nothing", async () => {
    const { calls, commands, pending, state } = together();
    state.isSlow = true;
    const renamed = commands.rename("Ausgaben");
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(renamed).resolves.toBe("locked");
    expect(pending).toHaveLength(1);
    pending[0]?.(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toEqual([]);
    expect(pending).toHaveLength(1);
  });

  it("stops trying once the person gives up", async () => {
    const { calls, commands, state } = together();
    state.locked = true;
    const waiting = new AbortController();
    const renamed = commands.rename("Ausgaben", waiting.signal);
    await vi.advanceTimersByTimeAsync(500);
    waiting.abort();
    await expect(renamed).resolves.toBe("locked");
    state.locked = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toEqual([]);
  });

  it("says at once that the sheets of a file are protected", async () => {
    const { commands, state } = together();
    state.isProtected = true;
    await expect(commands.rename("Ausgaben")).resolves.toBe("protected");
    await expect(commands.remove()).resolves.toBe("protected");
  });
});
