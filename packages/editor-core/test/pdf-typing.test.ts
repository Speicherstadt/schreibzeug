import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENGLISH_TEXTS } from "../src/engine-texts";
import type { PdfEngineApi, PdfWindow } from "../src/pdf-types";
import { followArrivingText, postponedPastes, textArrived } from "../src/pdf-typing";

const TEXT_FIELD = 30;

/** Eine Engine mit offenem Feld, deren Schriften laden, bis `state` etwas anderes sagt. */
const engine = () => {
  const state = { loading: true, open: true };
  const win = { closed: false, AscPDF: { FIELD_TYPES: { text: TEXT_FIELD, combobox: 31 } } };
  const api = {
    FontLoader: { isWorking: () => state.loading },
    getPDFDoc: () => ({
      activeForm: state.open ? { IsInForm: () => true, GetType: () => TEXT_FIELD } : null,
      mouseDownAnnot: null,
    }),
  };
  const outcome = { is: "waiting" };
  const leaving: { since?: number } = {};
  const start = () =>
    textArrived(win as unknown as PdfWindow, api as unknown as PdfEngineApi, {}, () => leaving.since).then(
      () => {
        outcome.is = "arrived";
      },
      (error: Error) => {
        outcome.is = error.message;
      },
    );
  return {
    state,
    start,
    outcome,
    leaving,
    win: win as unknown as PdfWindow,
    api: api as unknown as PdfEngineApi,
  };
};

describe("textArrived", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits while a font loads for an open field, and no longer", async () => {
    const { state, start, outcome } = engine();
    void start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(outcome.is).toBe("waiting");
    state.loading = false;
    await vi.advanceTimersByTimeAsync(50);
    expect(outcome.is).toBe("arrived");
  });

  it("does not wait without an open field, nor once it is left", async () => {
    const { state, start, outcome } = engine();
    void start();
    await vi.advanceTimersByTimeAsync(100);
    state.open = false;
    await vi.advanceTimersByTimeAsync(50);
    expect(outcome.is).toBe("arrived");
  });

  it("waits for a paste that has not asked for its font yet", async () => {
    const { state, start, outcome, api } = engine();
    state.loading = false;
    postponedPastes.add(api);
    void start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(outcome.is).toBe("waiting");
    postponedPastes.delete(api);
    await vi.advanceTimersByTimeAsync(50);
    expect(outcome.is).toBe("arrived");
  });

  it("waits only five more seconds for someone who leaves, whose editor closes after ten", async () => {
    const { start, outcome, leaving } = engine();
    void start();
    await vi.advanceTimersByTimeAsync(2_000);
    leaving.since = Date.now();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(outcome.is).toBe("waiting");
    await vi.advanceTimersByTimeAsync(150);
    expect(outcome.is).toBe("arrived");
  });

  it("fails after half a minute, so that nobody reads that the text is saved", async () => {
    const { start, outcome } = engine();
    void start();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(outcome.is).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1_100);
    expect(outcome.is).toBe(ENGLISH_TEXTS.fontStillLoading);
  });
});

describe("followArrivingText", () => {
  it("says that text waits from the start of loading its font to the end", async () => {
    const { state, win, api } = engine();
    const actions = new Map<string, () => void>();
    const told: boolean[] = [];
    Object.assign(api, {
      asc_registerCallback: (name: string, callback: () => void) => actions.set(name, callback),
    });
    followArrivingText(win, api, (isHeld) => told.push(isHeld));
    const emit = async (name: string) => {
      actions.get(name)?.();
      await Promise.resolve();
    };
    await emit("asc_onStartAction");
    expect(told).toEqual([true]);
    state.loading = false;
    await emit("asc_onEndAction");
    expect(told).toEqual([true, false]);
    // Ohne offenes Feld wartet kein Text.
    Object.assign(state, { loading: true, open: false });
    await emit("asc_onStartAction");
    expect(told.at(-1)).toBe(false);
  });
});
