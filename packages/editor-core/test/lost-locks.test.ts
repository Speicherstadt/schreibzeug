import { expect, it, vi } from "vitest";
import { followLocks } from "../src/lost-locks";

/** Fragt wie common/docscoapi.js: Die Antwort kommt vom Relay oder nach zehn Sekunden als Fehler. */
const engine = () => {
  const answers: Array<(answer: object) => void> = [];
  const asked: unknown[] = [];
  const relay = {
    askLock: (ids: unknown, answer?: unknown) => {
      asked.push(ids);
      if (typeof answer === "function") answers.push(answer as (answer: object) => void);
    },
  };
  const locks = followLocks({ CoAuthoringApi: relay } as Parameters<typeof followLocks>[0]);
  return { relay: relay as { askLock(ids: unknown, answer?: unknown): void }, answers, asked, locks };
};

it("asks the relay as long as it answers", () => {
  const { relay, answers, asked } = engine();
  const answer = vi.fn();
  relay.askLock(["feld"], answer);
  expect(asked).toEqual([["feld"]]);
  answers[0]?.({ error: "Already locked by Ben" });
  expect(answer.mock.calls).toEqual([[{ error: "Already locked by Ben" }]]);
});

it("grants what is still open once the relay is lost, and drops the late answer", () => {
  const { relay, answers, locks } = engine();
  const answer = vi.fn();
  relay.askLock(["feld"], answer);
  locks.takeOver(() => expect(answer).toHaveBeenCalledTimes(1));
  // Nach zehn Sekunden nähme die Engine damit ihre letzte Änderung zurück.
  answers[0]?.({ error: "Timed out" });
  expect(answer.mock.calls).toEqual([[{ lock: ["feld"] }]]);
});

it("grants what is asked meanwhile after the input is taken over, also a question the answer raises", () => {
  const { relay, asked, locks } = engine();
  const order: string[] = [];
  locks.takeOver(() => {
    relay.askLock(["zelle"], () => {
      order.push("zelle");
      relay.askLock(["zeile"], () => order.push("zeile"));
    });
    order.push("gefragt");
  });
  expect(order).toEqual(["gefragt", "zelle", "zeile"]);
  expect(asked).toEqual([]);
  relay.askLock(["danach"], () => {});
  expect(asked).toEqual([["danach"]]);
});

it("asks the relay again when taking over fails", () => {
  const { relay, asked, locks } = engine();
  expect(() =>
    locks.takeOver(() => {
      throw new Error("Die Engine ist kaputt");
    }),
  ).toThrow("kaputt");
  relay.askLock(["danach"]);
  expect(asked).toEqual([["danach"]]);
});

it("answers a question the engine would drop because the same one from before the break is still open", async () => {
  // common/docscoapi.js askLock: „Два раза для одного id нельзя запрашивать lock, не дождавшись ответа“.
  const waiting = new Map<string, (answer: object) => void>();
  const relay = {
    askLock: ([block]: Array<{ guid: string }>, answer: (answer: object) => void) => {
      const guid = block?.guid as string;
      if (!waiting.has(guid)) waiting.set(guid, answer);
    },
  };
  const locks = followLocks({ CoAuthoringApi: relay } as unknown as Parameters<typeof followLocks>[0]);
  const before = vi.fn();
  relay.askLock([{ guid: "feld" }], before);
  locks.takeOver(() => {});
  expect(before).toHaveBeenCalledTimes(1);

  // Zurück: Die nächste Taste im selben Feld. Die Engine sperrt sich gleich nach der Frage, also kommt die Antwort später.
  const after = vi.fn();
  relay.askLock([{ guid: "feld" }], after);
  expect(after).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(after).toHaveBeenCalledTimes(1);

  // Zehn Sekunden nach der ersten Frage gibt die Engine auf; danach antwortet wieder das Relay.
  waiting.get("feld")?.({ error: "Timed out" });
  waiting.delete("feld");
  expect(after).toHaveBeenCalledTimes(1);
  const later = vi.fn();
  relay.askLock([{ guid: "feld" }], later);
  await Promise.resolve();
  expect(later).not.toHaveBeenCalled();
  expect(waiting.has("feld")).toBe(true);
});

it("grants nothing itself without a break, even if the same block is asked for twice", async () => {
  // Wie docscoapi.js askLock: Eine zweite Frage zu einem Block im Zustand „gefragt“ bekommt einen Fehler.
  const waiting = new Map<string, (answer: object) => void>();
  const relay = {
    askLock: ([guid]: string[], answer: (answer: object) => void) => {
      if (waiting.has(guid as string)) answer({ error: `${guid}-lock` });
      else waiting.set(guid as string, answer);
    },
  };
  followLocks({ CoAuthoringApi: relay } as unknown as Parameters<typeof followLocks>[0]);
  const first = vi.fn();
  const second = vi.fn();
  relay.askLock(["absatz"], first);
  relay.askLock(["absatz"], second);
  await Promise.resolve();
  waiting.get("absatz")?.({ error: "Already locked by ben2" });
  expect(first).toHaveBeenCalledWith({ error: "Already locked by ben2" });
  expect(second).not.toHaveBeenCalledWith(expect.objectContaining({ lock: expect.anything() }));
});

it("answers the next question after a break even if the block was asked for twice right before it", async () => {
  vi.useFakeTimers();
  try {
    // common/docscoapi.js askLock: Fehler nach 100 ms, solange der Block „gefragt“ ist; keine Antwort, solange
    // nur noch die zehn Sekunden der ersten Frage laufen (`auth` leert die Sperren, nicht die Uhren).
    const asked = new Set<string>();
    const timers = new Set<string>();
    const relay = {
      askLock: ([{ guid }]: [{ guid: string }], answer: (answer: object) => void) => {
        if (asked.has(guid)) return void setTimeout(() => answer({ error: `${guid}-lock` }), 100);
        if (timers.has(guid)) return;
        asked.add(guid);
        timers.add(guid);
        setTimeout(() => {
          answer({ error: "Timed out" });
          timers.delete(guid);
        }, 10_000);
      },
    };
    const locks = followLocks({ CoAuthoringApi: relay } as unknown as Parameters<typeof followLocks>[0]);
    relay.askLock([{ guid: "feld" }], vi.fn());
    relay.askLock([{ guid: "feld" }], vi.fn());
    locks.takeOver(() => {});
    await vi.advanceTimersByTimeAsync(600);
    asked.clear();
    const after = vi.fn();
    relay.askLock([{ guid: "feld" }], after);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(after).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
