import { describe, expect, it } from "vitest";
import { createSession, type Incoming, receive, type Session } from "../src/collab/session";
import { switchAll } from "./switching";

const NOW = 1_800_000_000_000;
const send = (session: Session, who: string, data: Incoming) =>
  switchAll(receive(session, who, data, NOW), NOW);
const auth = (id: string): Incoming => ({ type: "auth", user: { id, username: id }, editorType: 1 });
const cell = (guid: string, column = 0) => ({
  guid,
  sheetId: "s1",
  type: 1,
  subType: null,
  rangeOrObjectId: { c1: column, r1: 0, c2: column, r2: 0 },
});
const ask = (...block: unknown[]): Incoming => ({ type: "getLock", block });

/** Anna schreibt in A1. */
const annaInA1 = () => {
  const both = send(send(createSession("file", 1, "key"), "a", auth("anna")).session, "b", auth("ben"));
  return send(both.session, "a", ask(cell("anna-1"))).session;
};

/**
 * Die Engine sucht in jeder Antwort die Kennung, nach der sie fragte: Steht sie dort mit jemand anderem,
 * verwirft sie die Eingabe sofort; fehlt sie, wartet sie zehn Sekunden (common/docscoapi.js `_onGetLock`).
 */
describe("a refused lock", () => {
  it("tells the engine at once who has the cell, under the key it asked for", () => {
    const { out, session } = send(annaInA1(), "b", ask(cell("ben-1")));
    expect(Object.keys(session.locks)).toEqual(["anna-1"]);
    expect(out.slice(1)).toEqual([
      {
        to: "self",
        message: { type: "getLock", locks: { "ben-1": { time: NOW, user: "anna1", block: cell("ben-1") } } },
      },
      // Und gibt sie gleich zurück: Nach Annas Speichern soll die Zelle für Ben nicht gesperrt bleiben.
      {
        to: "self",
        message: {
          type: "releaseLock",
          locks: [{ time: NOW, user: "anna1", block: cell("ben-1"), changes: null }],
        },
      },
    ]);
  });

  it("names the first of several blocks, the one the engine waits for", () => {
    const { out } = send(annaInA1(), "b", ask(cell("ben-1", 5), cell("ben-2")));
    expect(Object.keys(out[1]?.message.locks as object)).toEqual(["ben-1"]);
  });

  it("adds nothing when the list for everyone already says who holds the block", () => {
    expect(send(annaInA1(), "b", ask(cell("anna-1"))).out).toHaveLength(1);
  });

  it("does not send someone away who comes back to a cell another person has begun meanwhile", () => {
    const left = receive(annaInA1(), "a", { type: "close" }, NOW).session;
    const ben = send(left, "b", ask(cell("ben-1"))).session;
    const back = send(ben, "a2", { ...auth("anna"), sessionId: "a", block: [cell("anna-1")] });
    expect(back.out.find(({ message }) => message.type === "auth")?.message.result).toBe(1);
  });

  it("adds nothing when the lock is granted or nothing was asked for", () => {
    expect(send(annaInA1(), "b", ask(cell("ben-1", 1))).out).toHaveLength(1);
    expect(send(annaInA1(), "b", ask()).out).toHaveLength(1);
  });
});
