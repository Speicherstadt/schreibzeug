import { afterEach, describe, expect, it, vi } from "vitest";
import { valueIfGranted } from "../src/lock-answer";

type Answer = { lock?: string; error?: string };

/** Eine Engine mit einem Relay, das auf Sperren erst antwortet, wenn der Test es sagt. */
const createEngine = ({ isShared }: { isShared: boolean }) => {
  const answers: ((answer: Answer) => void)[] = [];
  const askLock = (_ids: unknown, callback: unknown) =>
    void answers.push(callback as (typeof answers)[number]);
  /** Ohne Verbindung hält die Engine die globale Sperre ein weiteres Mal (common/apiBase.js sync_StartAction). */
  const editing = {
    isLocked: false,
    isOffline: false,
    Get_GlobalLock: () => editing.isLocked || editing.isOffline,
  };
  /** word/Editor/History.js: Was gilt, sind die Punkte bis `Index`. */
  const History = { Points: [] as unknown[], Index: -1 };
  const change = () => {
    History.Points.push({});
    History.Index += 1;
  };
  /** Schickt die Änderungen an die anderen; das leert zu zweit den Verlauf (Send_Changes). */
  const send = () => {
    History.Points.length = 0;
    History.Index = -1;
  };
  const busy = { isLongAction: false };
  const api = {
    CoAuthoringApi: { askLock: askLock as (...args: unknown[]) => void },
    WordControl: { m_oLogicDocument: { CollaborativeEditing: editing, History } },
    forceSaveUndoRequest: false,
    isLongAction: () => busy.isLongAction,
  };
  /** Fragt wie OnEnd_CheckLock und hält zu zweit bis zur Antwort die globale Sperre. */
  const ask = (id: string) => {
    // Wie OnCallback_AskLock: gibt eine Sperre frei und nimmt den letzten Punkt zurück, wenn dann keine mehr gilt.
    api.CoAuthoringApi.askLock([id], ({ error }: Answer) => {
      if (!editing.Get_GlobalLock() || busy.isLongAction) return;
      if (editing.isLocked) editing.isLocked = false;
      else editing.isOffline = false;
      if (!error || editing.Get_GlobalLock()) return;
      // Document_Undo: Was schon gesendet ist, nimmt erst das nächste Speichern zurück.
      if (History.Index >= 0) History.Index -= 1;
      else api.forceSaveUndoRequest = true;
    });
    editing.isLocked = isShared;
    change();
  };
  return { api, answers, ask, editing, change, send, busy };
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

  it("keeps the value when the connection broke meanwhile and the engine leaves the change", async () => {
    const { api, answers, ask, editing } = createEngine({ isShared: true });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    editing.isOffline = true;
    answers[0]?.({ error: "Timed out" });
    expect(await result).toBe(1);
  });

  it.each([
    ["keeps the value when the connection broke meanwhile", { isOffline: true }, 1],
    ["has no value when the engine asks to take it back", {}, undefined],
    ["has no value when the engine is busy and asks for that afterwards", { isBusy: true }, undefined],
  ])("%s and the change had already been sent to the others", async (_, state, expected) => {
    const { isOffline = false, isBusy = false } = state as { isOffline?: boolean; isBusy?: boolean };
    const { api, answers, ask, editing, send, busy } = createEngine({ isShared: true });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    // Lief beim Auftrag schon ein Speichern, geht seine Änderung mit; die Sperre fragt die Engine erst danach.
    send();
    editing.isOffline = isOffline;
    busy.isLongAction = isBusy;
    answers[0]?.({ error: "Timed out" });
    expect(await result).toBe(expected);
  });

  it("keeps the value alone when the engine takes back what the person typed after it", async () => {
    const { api, answers, ask, editing, change } = createEngine({ isShared: false });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    await new Promise((resolve) => setTimeout(resolve));
    change();
    editing.isOffline = true;
    answers[0]?.({ error: "Timed out" });
    expect(await result).toBe(1);
  });

  it("has no value when the engine is busy and takes the change back afterwards", async () => {
    const { api, answers, ask, busy } = createEngine({ isShared: true });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    busy.isLongAction = true;
    answers[0]?.({ error: "gesperrt" });
    expect(await result).toBeUndefined();
  });

  it("keeps the value alone when no answer comes at all", async () => {
    vi.useFakeTimers();
    const { api, ask } = createEngine({ isShared: false });
    const result = valueIfGranted(api, () => {
      ask("absatz");
      return 1;
    });
    const settled = expect(result).resolves.toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    await settled;
  });

  it("tells the assistant to look before it repeats a job whose answer is open", async () => {
    vi.useFakeTimers();
    const { api, ask } = createEngine({ isShared: true });
    const failing = expect(valueIfGranted(api, () => ask("a"))).rejects.toThrow("outline");
    await vi.advanceTimersByTimeAsync(20_000);
    await failing;
  });

  it("listens to no lock in a spreadsheet, whose scripts ask for none", async () => {
    const askLock = vi.fn();
    const api = { CoAuthoringApi: { askLock }, isLongAction: () => false };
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
