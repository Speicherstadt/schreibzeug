import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENGLISH_TEXTS } from "../src/engine-texts";
import type { PdfEngineApi, PdfWindow } from "../src/pdf-types";
import { textArrived } from "../src/pdf-typing";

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
  const start = () =>
    textArrived(win as unknown as PdfWindow, api as unknown as PdfEngineApi, {}).then(
      () => {
        outcome.is = "arrived";
      },
      (error: Error) => {
        outcome.is = error.message;
      },
    );
  return { state, start, outcome };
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

  it("fails after half a minute, so that nobody reads that the text is saved", async () => {
    const { start, outcome } = engine();
    void start();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(outcome.is).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1_100);
    expect(outcome.is).toBe(ENGLISH_TEXTS.fontStillLoading);
  });
});
