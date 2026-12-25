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
