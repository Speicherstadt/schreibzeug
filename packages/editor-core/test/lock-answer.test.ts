import { afterEach, describe, expect, it, vi } from "vitest";
import { valueIfGranted } from "../src/lock-answer";

type Answer = { lock?: string; error?: string };

/** Eine Engine mit einem Relay, das auf Sperren erst antwortet, wenn der Test es sagt. */
const createEngine = ({ isShared }: { isShared: boolean }) => {
  const answers: ((answer: Answer) => void)[] = [];
  const askLock = (_ids: unknown, callback: unknown) =>
    void answers.push(callback as (typeof answers)[number]);
  const editing = { isLocked: false, Get_GlobalLock: () => editing.isLocked };
  const api = {
    CoAuthoringApi: { askLock: askLock as (...args: unknown[]) => void },
    WordControl: { m_oLogicDocument: { CollaborativeEditing: editing } },
  };
  /** Fragt wie OnEnd_CheckLock und hält zu zweit bis zur Antwort die globale Sperre. */
  const ask = (id: string) => {
    api.CoAuthoringApi.askLock([id], () => {
      editing.isLocked = false;
    });
    editing.isLocked = isShared;
  };
  return { api, answers, ask, editing };
};

afterEach(() => vi.useRealTimers());

describe("valueIfGranted", () => {
  it("has the value at once when the engine asks for no lock", async () => {
    const { api } = createEngine({ isShared: true });
    expect(await valueIfGranted(api, () => 3)).toBe(3);
  });

  it("waits for the answer, which the engine gets too", async () => {
    const { api, answers, ask, editing } = createEngine({ isShared: true });
    const before = api.CoAuthoringApi.askLock;
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    const settled = vi.fn();
    void result.then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    answers[0]?.({ lock: "absatz" });
    expect(await result).toBe(1);
    expect(editing.isLocked).toBe(false);
    expect(api.CoAuthoringApi.askLock).toBe(before);
  });

  it("has no value when the engine takes the change back", async () => {
    const { api, answers, ask } = createEngine({ isShared: true });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    answers[0]?.({ error: "gesperrt" });
    expect(await result).toBeUndefined();
  });

  it("keeps the value alone, where the engine takes nothing back", async () => {
    const { api, answers, ask } = createEngine({ isShared: false });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    answers[0]?.({ error: "Timed out" });
    expect(await result).toBe(1);
  });

  it("listens to no lock in a spreadsheet, whose scripts ask for none", async () => {
    const askLock = vi.fn();
    const api = { CoAuthoringApi: { askLock } };
    expect(await valueIfGranted(api, () => api.CoAuthoringApi.askLock(["zelle"]) ?? 1)).toBe(1);
    expect(askLock).toHaveBeenCalledOnce();
  });

  it("gives up when no answer comes, and lets go of the engine when the job throws", async () => {
    vi.useFakeTimers();
    const { api, ask } = createEngine({ isShared: true });
    const before = api.CoAuthoringApi.askLock;
    const failing = expect(valueIfGranted(api, () => ask("a"))).rejects.toThrow("nicht geantwortet");
    await vi.advanceTimersByTimeAsync(20_000);
    await failing;
    const thrown = valueIfGranted(api, () => {
      throw new Error("kaputt");
    });
    await expect(thrown).rejects.toThrow("kaputt");
    expect(api.CoAuthoringApi.askLock).toBe(before);
  });
});
