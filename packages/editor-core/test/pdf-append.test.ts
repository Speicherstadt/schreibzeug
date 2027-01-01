import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppendQueue } from "../src/pdf-append";
import type { PdfEngineApi, PdfWindow } from "../src/pdf-types";

/** Die Sperre der Engine: `answers` sind die Antworten des Relays, auf die sie wartet. */
const fakeEngine = () => {
  const state = { isLocked: false, isTheirs: false, hasOthers: false, isEnded: false };
  const asked: unknown[] = [];
  const answers: ((isRefused: boolean) => void)[] = [];
  const checked: unknown[] = [];
  const known: Record<string, unknown> = {};
  const doc = {
    Api: { CoAuthoringApi: { _CoAuthoringApi: { _locks: known } } },
    locks: {
      merge: {
        GetId: () => "12",
        Lock: {
          Check: (block: unknown) => checked.push(block),
          Get_Type: () => (state.isTheirs ? 3 : 1),
        },
      },
    },
    CollaborativeEditing: {
      Get_GlobalLock: () => state.isLocked,
      Have_OtherChanges: () => state.hasOthers,
      OnStart_CheckLock: () => checked.splice(0),
      OnEnd_CheckLock: (_fast: false, answer: (isRefused: boolean) => void) => {
        if (state.isTheirs) answer(true);
        else {
          asked.push(...checked);
          state.isLocked = true;
          answers.push((isRefused) => {
            state.isLocked = false;
            answer(isRefused);
          });
        }
        return true;
      },
    },
  };
  const queue = createAppendQueue(
    window as unknown as PdfWindow,
    { getPDFDoc: () => doc, getViewMode: () => state.isEnded } as unknown as PdfEngineApi,
  );
  return { state, asked, answers, queue, known };
};

describe("createAppendQueue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks for the lock of the whole document and appends after the answer", () => {
    const { asked, answers, queue } = fakeEngine();
    const run = vi.fn();
    queue(run);
    expect(asked).toEqual([{ type: 3, objId: "12", guid: "12" }]);
    expect(run).not.toHaveBeenCalled();
    answers[0]?.(false);
    expect(run).toHaveBeenCalledOnce();
  });

  it("asks once for everything that waits and keeps the order", () => {
    const { asked, answers, queue } = fakeEngine();
    const order: number[] = [];
    for (const n of [1, 2, 3]) queue(() => order.push(n));
    vi.advanceTimersByTime(500);
    expect(asked).toHaveLength(1);
    answers[0]?.(false);
    expect(order).toEqual([1, 2, 3]);
  });

  it("asks again after a refusal, once the pages of the other person have arrived", () => {
    const { state, asked, answers, queue } = fakeEngine();
    const run = vi.fn();
    queue(run);
    state.isTheirs = true;
    answers[0]?.(true);
    vi.advanceTimersByTime(500);
    expect(asked).toHaveLength(1);
    Object.assign(state, { isTheirs: false, hasOthers: true });
    vi.advanceTimersByTime(500);
    expect(asked).toHaveLength(1);
    state.hasOthers = false;
    vi.advanceTimersByTime(40);
    answers[1]?.(false);
    expect(run).toHaveBeenCalledOnce();
  });

  it("forgets a question the relay did not answer in time, but not who holds the lock", () => {
    const { state, answers, queue, known } = fakeEngine();
    known[12] = { state: 1 };
    queue(() => {});
    expect(known).toEqual({});
    known[12] = { state: 3 };
    state.isTheirs = true;
    answers[0]?.(true);
    vi.advanceTimersByTime(500);
    expect(known).toEqual({ 12: { state: 3 } });
  });

  it("does not append while pages that came before the answer are not played in", () => {
    const { state, answers, queue } = fakeEngine();
    const run = vi.fn();
    queue(run);
    state.hasOthers = true;
    answers[0]?.(false);
    expect(run).not.toHaveBeenCalled();
    state.hasOthers = false;
    vi.advanceTimersByTime(40);
    answers[1]?.(false);
    expect(run).toHaveBeenCalledOnce();
  });

  it("tells once when it takes long, and never when it does not", () => {
    const { answers, queue } = fakeEngine();
    const [slow, quick] = [vi.fn(), vi.fn()];
    queue(() => {}, { onWait: slow, onEnded: () => {} });
    vi.advanceTimersByTime(5000);
    expect(slow).toHaveBeenCalledOnce();
    answers[0]?.(false);
    queue(() => {}, { onWait: quick, onEnded: () => {} });
    answers[1]?.(false);
    vi.advanceTimersByTime(5000);
    expect(quick).not.toHaveBeenCalled();
  });

  it("says that nothing is appended any more once editing has ended", () => {
    const { state, answers, queue } = fakeEngine();
    const [run, onWait, onEnded] = [vi.fn(), vi.fn(), vi.fn()];
    queue(run, { onWait, onEnded });
    state.isEnded = true;
    answers[0]?.(true);
    vi.advanceTimersByTime(5000);
    expect([run, onWait, onEnded].map((mock) => mock.mock.calls.length)).toEqual([0, 0, 1]);
    queue(run, { onWait, onEnded });
    expect(onEnded).toHaveBeenCalledTimes(2);
  });

  it("appends the next one when the engine stops at one", () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { answers, queue } = fakeEngine();
    const next = vi.fn();
    queue(() => {
      throw new Error("engine");
    });
    queue(next);
    answers[0]?.(false);
    expect(reported).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });
});
