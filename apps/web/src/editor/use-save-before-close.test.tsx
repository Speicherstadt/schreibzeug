import { type CoreState, createStore, initialCoreState } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineLeaving, type LeaveSource, textLeaving } from "./leave-source";
import { useSaveBeforeClose } from "./use-save-before-close";
import type { SaveOutcome } from "./use-text-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desktop = window as { schreibzeugDesktop?: unknown; schreibzeugMayClose?: () => boolean };

let root: Root;
const Editor = ({ source, saving }: { source: LeaveSource | null; saving: boolean }) => {
  useSaveBeforeClose(source, saving);
  return null;
};
const show = (source: LeaveSource | null, saving = false) =>
  act(async () => root.render(<Editor source={source} saving={saving} />));

/** Die Frage der Desktop-App (ending.rs), auch nachdem ein Speichern angekommen ist. */
const mayClose = async () => {
  await act(async () => {});
  return desktop.schreibzeugMayClose?.();
};

/** Ein Dokument mit Ungespeichertem; `stored` beantwortet das Speichern. */
const typedDocument = () => {
  const stored = Promise.withResolvers<boolean>();
  const store = createStore<CoreState>({
    ...initialCoreState,
    document: { ...initialCoreState.document, modified: true },
  });
  const save = vi.fn(async () => {
    const isStored = await stored.promise;
    if (isStored) store.set((state) => ({ ...state, document: { ...state.document, modified: false } }));
    return isStored;
  });
  const leave = vi.fn();
  const stay = vi.fn();
  const source = engineLeaving({ store, leave, stay }, { finished: false, save });
  const type = () => store.set((state) => ({ ...state, document: { ...state.document, modified: true } }));
  return { source, save, stored, type, leave, stay };
};

/** Die Desktop-App schließt Fenster ohne `beforeunload`: Vorher fragt sie die Seite (#728). */
describe("Schließen in der Desktop-App", () => {
  beforeEach(() => {
    desktop.schreibzeugDesktop = true;
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    delete desktop.schreibzeugDesktop;
  });

  it("speichert auf die erste Frage und gibt das Fenster danach frei", async () => {
    const { source, save, stored } = typedDocument();
    await show(source);
    expect(save).not.toHaveBeenCalled();
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(false);
    stored.resolve(true);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("speichert bei der nächsten Frage wieder, wenn das Fenster doch offen blieb", async () => {
    const text = { modified: true };
    const save = vi.fn(async (): Promise<SaveOutcome> => {
      text.modified = false;
      return "stored";
    });
    const editor = { state: () => text } as Parameters<typeof textLeaving>[0];
    await show(textLeaving(editor, { save, bases: () => ["a"], conflict: false }));
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(true);
    text.modified = true;
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("speichert wieder, wenn das Speichern erst nach der letzten Frage ankam und das Fenster offen blieb", async () => {
    vi.useFakeTimers({ toFake: ["performance", "Date", "setTimeout", "clearTimeout"] });
    try {
      const { source, save, stored, type } = typedDocument();
      await show(source);
      // Die Frist der App läuft ab, sie fragt nicht mehr; die Person bleibt auf die Rückfrage des Browsers hin.
      expect(await mayClose()).toBe(false);
      stored.resolve(true);
      await act(async () => {});
      vi.advanceTimersByTime(60_000);
      type();
      expect(await mayClose()).toBe(false);
      expect(await mayClose()).toBe(true);
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("speichert auch eine Textdatei, von der der Server nichts weiß", async () => {
    const text = { modified: true };
    const save = vi.fn(async (): Promise<SaveOutcome> => {
      text.modified = false;
      return "stored";
    });
    const editor = { state: () => text } as Parameters<typeof textLeaving>[0];
    await show(textLeaving(editor, { save, bases: () => ["a"], conflict: false }));
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("gibt das Fenster sofort frei, wenn nichts offen ist oder die Person nur zusieht", async () => {
    await show(null);
    expect(await mayClose()).toBe(true);
  });

  it("wartet auf ein Speichern, das schon läuft", async () => {
    await show(null, true);
    expect(await mayClose()).toBe(false);
    await show(null, false);
    expect(await mayClose()).toBe(true);
  });

  it("wartet auf ein laufendes Speichern, bis es ankommt, auch wenn sonst nichts offen ist", async () => {
    await show(null, true);
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(false);
    await show(null, false);
    expect(await mayClose()).toBe(true);
  });

  it("sagt dem Editor, dass jemand geht, und danach, dass er vielleicht doch bleibt", async () => {
    const { source, stored, leave, stay } = typedDocument();
    await show(source);
    expect(await mayClose()).toBe(false);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(stay).not.toHaveBeenCalled();
    stored.resolve(true);
    expect(await mayClose()).toBe(true);
    expect(stay).toHaveBeenCalledTimes(1);
  });

  it("hält das Fenster auch nicht auf, wenn das Speichern wirft", async () => {
    const { source, stored } = typedDocument();
    await show(source);
    expect(await mayClose()).toBe(false);
    stored.reject(new Error("Die Engine antwortet nicht."));
    expect(await mayClose()).toBe(true);
  });

  it("gibt das Fenster nach einem gescheiterten Speichern frei, auch lange nach dem Laden der Seite", async () => {
    vi.useFakeTimers({ toFake: ["performance", "Date", "setTimeout", "clearTimeout"] });
    try {
      const { source, save, stored } = typedDocument();
      await show(source);
      vi.advanceTimersByTime(60_000);
      expect(await mayClose()).toBe(false);
      stored.resolve(false);
      expect(await mayClose()).toBe(true);
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hält das Fenster nicht auf, wenn das Speichern scheitert", async () => {
    const { source, save, stored } = typedDocument();
    await show(source);
    expect(await mayClose()).toBe(false);
    stored.resolve(false);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("beantwortet die Frage nur, solange der Editor offen ist, und nicht im Browser", async () => {
    await show(null);
    await act(async () => root.render(null));
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    delete desktop.schreibzeugDesktop;
    await show(null);
    expect(desktop.schreibzeugMayClose).toBeUndefined();
  });
});
