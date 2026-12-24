import { afterEach, describe, expect, it, vi } from "vitest";
import { valueIfGranted, withLockAnswer } from "../src/lock-answer";

/** Ein Relay, das auf Sperren erst antwortet, wenn der Test es sagt. */
const createRelay = () => {
  const answers: ((answer: { lock?: string; error?: string }) => void)[] = [];
  const askLock = (_ids: unknown, callback: unknown) =>
    void answers.push(callback as (typeof answers)[number]);
  return { api: { CoAuthoringApi: { askLock: askLock as (...args: unknown[]) => void } }, answers };
};

afterEach(() => vi.useRealTimers());

describe("withLockAnswer", () => {
  it("holds at once when the engine asks for no lock", async () => {
    const { api } = createRelay();
    expect(await withLockAnswer(api, () => 3)).toEqual({ value: 3, isGranted: true });
  });

  it("waits for the answer, which the engine gets first", async () => {
    const { api, answers } = createRelay();
    const before = api.CoAuthoringApi.askLock;
    const engine = vi.fn();
    const result = withLockAnswer(api, () => {
      api.CoAuthoringApi.askLock(["absatz"], engine);
      return 1;
    });
    const settled = vi.fn();
    void result.then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    answers[0]?.({ lock: "absatz" });
    expect(await result).toEqual({ value: 1, isGranted: true });
    expect(engine).toHaveBeenCalledWith({ lock: "absatz" });
    expect(api.CoAuthoringApi.askLock).toBe(before);
  });

  it("says when one of several locks is refused", async () => {
    const { api, answers } = createRelay();
    const result = withLockAnswer(api, async () => {
      api.CoAuthoringApi.askLock(["a"], undefined);
      api.CoAuthoringApi.askLock(["b"], undefined);
    });
    answers[0]?.({ lock: "a" });
    answers[1]?.({ error: "gesperrt" });
    expect((await result).isGranted).toBe(false);
    const undone = valueIfGranted(api, () => {
      api.CoAuthoringApi.askLock(["c"], undefined);
      return 1;
    });
    answers[2]?.({ error: "gesperrt" });
    expect(await undone).toBeUndefined();
    expect(await valueIfGranted(api, () => 1)).toBe(1);
  });

  it("gives up when no answer comes, and lets go of the engine when the job throws", async () => {
    vi.useFakeTimers();
    const { api } = createRelay();
    const before = api.CoAuthoringApi.askLock;
    const result = withLockAnswer(api, () => api.CoAuthoringApi.askLock(["a"], undefined));
    const failing = expect(result).rejects.toThrow("Der Server hat nicht geantwortet");
    await vi.advanceTimersByTimeAsync(20_000);
    await failing;
    const thrown = withLockAnswer(api, () => {
      throw new Error("kaputt");
    });
    await expect(thrown).rejects.toThrow("kaputt");
    expect(api.CoAuthoringApi.askLock).toBe(before);
  });
});
