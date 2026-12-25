import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyAfterSending, SEND_TIMEOUT_MS, sendPending } from "../src/send-pending";

/** Eine Engine, die sendet wie common/apiBase.js asc_Save: Bis zum `unSaveLock` nimmt sie kein zweites an. */
const setup = () => {
  const observers = new Set<(json: string) => void>();
  const api = {
    canSave: true,
    unsent: true,
    others: false,
    refuses: false,
    sends: 0,
    _haveChanges: () => api.unsent,
    _haveOtherChanges: () => api.others,
    asc_Save: (_isAutoSave: boolean) => {
      if (!api.canSave || api.refuses) return false;
      api.canSave = false;
      api.unsent = false;
      api.sends += 1;
      return true;
    },
  };
  const channel = {
    observe: (observer: (json: string) => void) => {
      observers.add(observer);
      return () => observers.delete(observer);
    },
  };
  const relay = (type: string, extra: object = {}) => {
    for (const observer of [...observers]) observer(JSON.stringify({ type, ...extra }));
    if (type === "unSaveLock") api.canSave = true;
  };
  const start = () => {
    const state = { done: false, answered: null as boolean | null };
    void sendPending(api, channel).then((answered) => {
      Object.assign(state, { done: true, answered });
    });
    return state;
  };
  return { api, observers, relay, start };
};

/** Lässt laufen, was schon entschieden ist. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("sendPending", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("lässt die Engine senden und wartet, bis das Relay die Änderung hat", async () => {
    const { api, observers, relay, start } = setup();
    const sending = start();
    expect(api.sends).toBe(1);
    relay("saveLock", { saveLock: false });
    await settle();
    expect(sending.done).toBe(false);
    relay("unSaveLock");
    await settle();
    expect(sending).toEqual({ done: true, answered: true });
    expect(observers.size).toBe(0);
  });

  it("wartet nicht, wenn nichts offen ist", async () => {
    const { api, start } = setup();
    api.unsent = false;
    const sending = start();
    await settle();
    expect(sending.done).toBe(true);
    expect(api.sends).toBe(0);
  });

  it("wartet ein laufendes Senden ab und schickt den Rest hinterher", async () => {
    const { api, relay, start } = setup();
    api.canSave = false; // das Autosave der Engine war schneller, danach wurde weitergetippt
    const sending = start();
    expect(api.sends).toBe(0);
    relay("unSaveLock");
    await settle();
    expect(api.sends).toBe(1);
    expect(sending.done).toBe(false);
    relay("unSaveLock");
    await settle();
    expect(sending.done).toBe(true);
  });

  it("wartet ein laufendes Senden auch ab, wenn es schon alles enthält", async () => {
    const { api, relay, start } = setup();
    api.asc_Save(true);
    const sending = start();
    await settle();
    expect(sending.done).toBe(false);
    relay("unSaveLock");
    await settle();
    expect(sending.done).toBe(true);
    expect(api.sends).toBe(1);
  });

  it("hält niemanden auf, der dabei weitertippt", async () => {
    const { api, relay, start } = setup();
    const sending = start();
    api.unsent = true;
    relay("unSaveLock");
    await settle();
    expect(sending.done).toBe(true);
    expect(api.sends).toBe(1);
  });

  it("wartet nicht auf eine Engine, die gerade nicht senden kann", async () => {
    const { api, start } = setup();
    api.refuses = true; // etwa in einer Bildschirmpräsentation (_saveCheck)
    const sending = start();
    await settle();
    expect(sending.done).toBe(true);
  });

  it("wartet nicht, wenn gerade jemand anderes sendet und das Relay ablehnt", async () => {
    const { relay, start } = setup();
    const sending = start();
    relay("saveLock", { saveLock: true });
    await settle();
    expect(sending).toEqual({ done: true, answered: true });
  });

  it("wartet auch, bis die Engine übernommen hat, was dabei von anderen kam", async () => {
    // Erst nach dem `unSaveLock` wendet sie es an (word/api.js _autoSaveInner): Bis dahin fehlt es der Kopie.
    const { api, relay, start } = setup();
    const sending = start();
    api.others = true;
    relay("unSaveLock");
    await vi.advanceTimersByTimeAsync(100);
    expect(sending.done).toBe(false);
    api.others = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(sending).toEqual({ done: true, answered: true });
  });

  it("wartet insgesamt nie länger als die Frist, auch in mehreren Schritten", async () => {
    const { api, relay, start } = setup();
    api.canSave = false;
    const sending = start();
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 100);
    relay("unSaveLock");
    await vi.advanceTimersByTimeAsync(100);
    expect(sending).toEqual({ done: true, answered: false });
  });

  it("gibt nach der Frist auf, wenn das Relay nicht antwortet", async () => {
    const { observers, start } = setup();
    const sending = start();
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1);
    expect(sending.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(sending).toEqual({ done: true, answered: false });
    expect(observers.size).toBe(0);
  });
});

describe("copyAfterSending", () => {
  const steps = (typing: boolean) => {
    const state = { index: 3, text: "Anna" };
    return copyAfterSending({
      send: async () => void Object.assign(state, { index: 7, text: "Anna, Fri" }),
      held: () => ({ index: state.index }),
      file: async () => new TextEncoder().encode(state.text),
      early: {
        copy: () => {
          const { text } = state;
          return async () => new TextEncoder().encode(text);
        },
        cutsTyping: () => typing,
      },
    });
  };

  it("nimmt die Kopie nach dem Senden, solange niemand tippt", async () => {
    expect(await steps(false)).toEqual({ index: 7, bytes: new TextEncoder().encode("Anna, Fri") });
  });

  it("nimmt sonst die von vorher und zählt nur mit, was sie enthält", async () => {
    expect(await steps(true)).toEqual({ index: 3, bytes: new TextEncoder().encode("Anna") });
  });
});
