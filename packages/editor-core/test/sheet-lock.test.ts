import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSheetCommands } from "../src/cell-commands";
import { initialSheetState, type SheetState } from "../src/cell-state";
import type { CellEngineApi } from "../src/engine-types";

type Answer = (isGranted: boolean) => void;

/**
 * Eine Mappe mit „Preise“ (gezeigt) und „Archiv“, zu zweit. `locked`: Jemand anderes hält eine Sperre; die Engine kennt
 * sie oder erst das Relay. Die Befehle fragen danach wie in sdkjs cell/api.js: Hinzufügen geht trotz Schutz
 * (_addWorksheetsCheck), und ist die Engine beschäftigt, fragt sie nicht.
 */
const together = (names = ["Preise", "Archiv"], hidden: string[] = []) => {
  const calls: unknown[][] = [];
  const pending: Answer[] = [];
  const state = {
    locked: false,
    unapplied: false,
    busy: false,
    loading: false,
    cellOpen: false,
    wrongFormula: false,
    isProtected: false,
    isSlow: false,
  };
  const sheets = { current: names.map((name) => ({ id: name, name, hidden: hidden.includes(name) })) };
  const editing = {
    lock: (_wanted: object[], answer?: Answer) => {
      if (state.isSlow && answer) pending.push(answer);
      else answer?.(!state.locked);
      return !state.locked;
    },
    getLockIntersection: () => (state.unapplied ? {} : false),
    getCollaborativeEditing: () => true,
  };
  const { lock } = editing;
  const asking =
    (name: string) =>
    (...args: unknown[]) => {
      if (state.busy || (state.isProtected && name !== "add")) return false;
      editing.lock([{}], (isGranted) => isGranted && calls.push([name, ...args]));
      return true;
    };
  const api = {
    collaborativeEditing: editing,
    asc_closeCellEditor: () => {
      calls.push(["close"]);
      return !state.wrongFormula;
    },
    asc_getCellEditMode: () => state.cellOpen,
    isLongAction: () => state.loading,
    asc_getWorksheetsCount: () => sheets.current.length,
    asc_getWorksheetId: (index: number) => sheets.current[index]?.id,
    asc_getWorksheetName: (index: number) => sheets.current[index]?.name,
    asc_isProtectedWorkbook: () => state.isProtected,
    asc_addWorksheet: asking("add"),
    asc_renameWorksheet: asking("rename"),
    asc_deleteWorksheet: asking("delete"),
  } as unknown as CellEngineApi;
  const getState = (): SheetState => ({ ...initialSheetState, sheets: sheets.current, activeSheet: 0 });
  const commands = createSheetCommands(api, getState);
  return {
    calls,
    changes: () => calls.filter(([name]) => name !== "close"),
    pending,
    state,
    sheets,
    editing,
    lock,
    commands,
  };
};

describe("the commands for sheets", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("adds, renames and deletes at once when no sheet is locked, and leaves the engine's lock as it was", async () => {
    const { calls, commands, editing, lock } = together();
    await expect(commands.add()).resolves.toBe("done");
    await expect(commands.rename("Preise", " Ausgaben ")).resolves.toBe("done");
    await expect(commands.remove()).resolves.toBe("done");
    // Vorher schließt jeder die offene Zelle: Bis dahin übernähme die Engine nichts von anderen.
    expect(calls).toEqual([
      ["close"],
      ["add", "Tabelle1"],
      ["close"],
      ["rename", "Ausgaben", "Preise"],
      ["close"],
      ["delete", [0]],
    ]);
    expect(editing.lock).toBe(lock);
  });

  it("does not ask for a name that is not allowed, nor for the one the sheet has", async () => {
    const { changes, commands } = together();
    await expect(commands.rename("Preise", "Archiv")).resolves.toBe("invalid");
    await expect(commands.rename("Preise", "Q1/Q2")).resolves.toBe("invalid");
    await expect(commands.rename("Preise", "Preise")).resolves.toBe("done");
    expect(changes()).toEqual([]);
  });

  it("does not delete the last visible sheet", async () => {
    const { changes, commands } = together(["Preise", "Versteckt"], ["Versteckt"]);
    await expect(commands.remove()).resolves.toBe("invalid");
    expect(changes()).toEqual([]);
  });

  it.each([
    ["another person holds a sheet", "locked"],
    ["another person's change is not applied yet", "unapplied"],
    ["the engine still waits for another answer", "busy"],
    ["a cell is open, typed into since", "cellOpen"],
    ["fonts for another person's change are loading", "loading"],
  ] as const)("tries again while %s", async (_when, reason) => {
    const { changes, commands, state } = together();
    state[reason] = true;
    const added = commands.add();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(changes()).toEqual([]);
    state[reason] = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(added).resolves.toBe("done");
    expect(changes()).toEqual([["add", "Tabelle1"]]);
  });

  // Die Engine hat das neue Blatt dann schon, meldet es aber erst mit der Schrift (cell/model/Workbook.js
  // DeserializeHistory). Mit der alten Reihenfolge träfe der Index ein anderes Blatt.
  it("deletes the sheet meant, not one that came in before it while its font loads", async () => {
    const { changes, commands, sheets, state } = together();
    state.loading = true;
    const deleted = commands.remove();
    await vi.advanceTimersByTimeAsync(500);
    sheets.current = [{ id: "Neu", name: "Neu", hidden: false }, ...sheets.current];
    state.loading = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(deleted).resolves.toBe("done");
    expect(changes()).toEqual([["delete", [1]]]);
  });

  it("looks at the sheets anew with every try", async () => {
    const { changes, commands, sheets, state } = together();
    state.locked = true;
    const added = commands.add();
    const renamed = commands.rename("Preise", "Ausgaben");
    const deleted = commands.remove();
    await vi.advanceTimersByTimeAsync(500);
    // Inzwischen hat die andere Person ein Blatt davor eingefügt und eines „Ausgaben“ genannt.
    sheets.current = ["Tabelle1", "Preise", "Ausgaben"].map((name) => ({ id: name, name, hidden: false }));
    state.locked = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(Promise.all([added, renamed, deleted])).resolves.toEqual(["done", "invalid", "done"]);
    expect(changes()).toEqual([
      ["add", "Tabelle2"],
      ["delete", [1]],
    ]);
  });

  // Solange die Engine speichert, fragt sie erst danach (common/docscoapi.js askLock, _lockBuffer) und übernimmt
  // vorher Fremdes (cell/api.js _onSaveCallbackInner). Name und Stelle des Blatts hat sie sich da schon gemerkt.
  it.each([
    ["the sheets changed before the answer came", "Tabelle2", 100],
    ["a font for another person's change loads when the answer comes", "Tabelle1", 500],
  ])("looks at the sheets anew when %s", async (_when, name, loadingMs) => {
    const { changes, commands, pending, sheets, state } = together();
    state.isSlow = true;
    const added = commands.add();
    await vi.advanceTimersByTimeAsync(300);
    if (name === "Tabelle2") {
      sheets.current = [{ id: "Neu", name: "Tabelle1", hidden: false }, ...sheets.current];
    } else state.loading = true;
    state.isSlow = false;
    pending[0]?.(true);
    expect(changes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(loadingMs);
    state.loading = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(added).resolves.toBe("done");
    expect(changes()).toEqual([["add", name]]);
  });

  // Sonst nähme die Engine die Stelle, an der es stand (cell/api.js asc_deleteWorksheet, `getIndex`).
  it("deletes no other sheet when the other person's deletion of this one comes before the answer", async () => {
    const { changes, commands, pending, sheets, state } = together(["Preise", "Archiv", "Notizen"]);
    state.isSlow = true;
    const deleted = commands.remove();
    sheets.current = sheets.current.slice(1);
    state.isSlow = false;
    pending[0]?.(true);
    await vi.advanceTimersByTimeAsync(100);
    await expect(deleted).resolves.toBe("done");
    expect(changes()).toEqual([]);
  });

  it("waits for a cell opened before the answer came", async () => {
    const { changes, commands, pending, state } = together();
    state.isSlow = true;
    const added = commands.add();
    Object.assign(state, { cellOpen: true, isSlow: false });
    pending[0]?.(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(changes()).toEqual([]);
    state.cellOpen = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(added).resolves.toBe("done");
    expect(changes()).toEqual([["add", "Tabelle1"]]);
  });

  // Hinzufügen und Löschen wechseln das Blatt; ist die Zelle dabei offen, stürzt die Engine ab, wenn sie danach schließt
  // (e2e/open-cell.spec.ts).
  it("renames next to a cell that a wrong formula keeps open, but neither adds nor deletes", async () => {
    const { changes, commands, state } = together();
    Object.assign(state, { cellOpen: true, wrongFormula: true });
    const outcomes = Promise.all([commands.rename("Preise", "Ausgaben"), commands.add(), commands.remove()]);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(outcomes).resolves.toEqual(["done", "locked", "locked"]);
    expect(changes()).toEqual([["rename", "Ausgaben", "Preise"]]);
  });

  it("waits for a cell opened after the one with the wrong formula", async () => {
    const { changes, commands, state } = together();
    Object.assign(state, { cellOpen: true, wrongFormula: true, locked: true });
    const renamed = commands.rename("Preise", "Ausgaben");
    await vi.advanceTimersByTimeAsync(500);
    state.cellOpen = false;
    await vi.advanceTimersByTimeAsync(100);
    Object.assign(state, { cellOpen: true, locked: false });
    await vi.advanceTimersByTimeAsync(500);
    expect(changes()).toEqual([]);
    state.cellOpen = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(renamed).resolves.toBe("done");
  });

  it("neither renames nor deletes another sheet when the other person has deleted this one", async () => {
    const { changes, commands, sheets, state } = together(["Preise", "Archiv", "Notizen"]);
    state.locked = true;
    const renamed = commands.rename("Preise", "Ausgaben");
    const deleted = commands.remove();
    await vi.advanceTimersByTimeAsync(500);
    sheets.current = sheets.current.slice(1);
    state.locked = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(Promise.all([renamed, deleted])).resolves.toEqual(["gone", "done"]);
    expect(changes()).toEqual([]);
  });

  it("gives up after ten seconds, and a late yes changes nothing", async () => {
    const { changes, commands, pending, state } = together();
    state.isSlow = true;
    const renamed = commands.rename("Preise", "Ausgaben");
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(renamed).resolves.toBe("locked");
    expect(pending).toHaveLength(1);
    pending[0]?.(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes()).toEqual([]);
    expect(pending).toHaveLength(1);
  });

  // Sonst sagte sich die Engine ab da jede Sperre selbst zu.
  it("leaves the engine's lock as it was after a late answer", async () => {
    const { commands, editing, lock, pending, state } = together();
    state.isSlow = true;
    const added = commands.add();
    pending[0]?.(true);
    await expect(added).resolves.toBe("done");
    expect(editing.lock).toBe(lock);
  });

  it("stops trying once the person gives up", async () => {
    const { changes, commands, state } = together();
    state.locked = true;
    const waiting = new AbortController();
    const renamed = commands.rename("Preise", "Ausgaben", waiting.signal);
    await vi.advanceTimersByTimeAsync(500);
    waiting.abort();
    await expect(renamed).resolves.toBe("locked");
    state.locked = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(changes()).toEqual([]);
  });

  it("says at once that the sheets of a file are protected", async () => {
    const { changes, commands, state } = together();
    state.isProtected = true;
    await expect(commands.rename("Preise", "Ausgaben")).resolves.toBe("protected");
    await expect(commands.remove()).resolves.toBe("protected");
    // Eines hinzufügen lässt die Engine zu, auch wenn sie gerade noch auf etwas wartet.
    state.busy = true;
    const added = commands.add();
    await vi.advanceTimersByTimeAsync(500);
    state.busy = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(added).resolves.toBe("done");
    expect(changes()).toEqual([["add", "Tabelle1"]]);
  });
});
