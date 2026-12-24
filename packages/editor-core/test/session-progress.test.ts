import { describe, expect, it } from "vitest";
import { initialCoreState, reduceCore } from "../src/core-state";
import {
  AUTOSAVE_DELAY,
  autosaveDelay,
  initialProgress,
  isAhead,
  readProgress,
  type SessionProgress,
} from "../src/session-progress";

const read = (messages: object[], start: SessionProgress = initialProgress) =>
  messages.reduce<SessionProgress>(
    (progress, message) => readProgress(progress, JSON.stringify(message)),
    start,
  );

describe("readProgress", () => {
  it("counts the log a newcomer gets, others' changes and its own placed changes", () => {
    expect(read([{ type: "authChanges", changes: [1, 2] }])).toEqual({
      ...initialProgress,
      seen: 2,
    });
    expect(read([{ type: "saveChanges", changes: [], syncChangesIndex: 5 }])).toMatchObject({
      seen: 5,
      lastAuthor: "other",
    });
    expect(read([{ type: "unSaveLock", index: 4, syncChangesIndex: 6 }])).toMatchObject({
      seen: 6,
      lastAuthor: "me",
    });
  });

  it("follows the relay's saved index, also back: the newest version may hold less", () => {
    expect(
      read([
        { type: "schreibzeug:saved", index: 4 },
        { type: "schreibzeug:saved", index: 2 },
      ]).saved,
    ).toBe(2);
  });

  it("knows the id it last joined with: a refused restore gives none", () => {
    const joined = read([{ type: "auth", result: 1, sessionId: "id-1" }]);
    expect(joined.member).toBe("id-1");
    expect(
      read(
        [
          { type: "error", code: 4004 },
          { type: "auth", result: 0 },
        ],
        joined,
      ),
    ).toBe(joined);
    expect(read([{ type: "auth", result: 1, sessionId: "id-2" }], joined).member).toBe("id-2");
  });

  it("leaves the progress as it is for other messages and broken text", () => {
    expect(readProgress(initialProgress, '{"type":"cursor"}')).toBe(initialProgress);
    expect(readProgress(initialProgress, "{")).toBe(initialProgress);
    expect(readProgress(initialProgress, "null")).toBe(initialProgress);
    expect(read([{ type: "unSaveLock", syncChangesIndex: -1 }])).toBe(initialProgress);
  });

  it("keeps the last saved index when a saved message does not fit, and ignores fields it does not know", () => {
    const start = read([{ type: "schreibzeug:saved", index: 4, version: 7 }]);
    expect(start.saved).toBe(4);
    for (const index of [undefined, "5", -1, 1.5]) {
      expect(read([{ type: "schreibzeug:saved", index }], start)).toBe(start);
    }
  });
});

describe("autosaveDelay", () => {
  const ahead = (lastAuthor: SessionProgress["lastAuthor"]) => ({
    ...initialProgress,
    seen: 3,
    saved: 1,
    lastAuthor,
  });

  it("has nothing to save when the stored version holds everything and nothing is pending", () => {
    const stored: SessionProgress = { ...initialProgress, seen: 2, saved: 2, lastAuthor: "me" };
    expect(isAhead(stored)).toBe(false);
    expect(autosaveDelay(stored, false)).toBeNull();
  });

  it("lets the author of the newest change save first and the others later", () => {
    expect(autosaveDelay(ahead("me"), false)).toBe(AUTOSAVE_DELAY.author);
    expect(autosaveDelay(ahead("other"), false)).toBe(AUTOSAVE_DELAY.fallback);
    expect(autosaveDelay(ahead(null), false)).toBe(AUTOSAVE_DELAY.author);
  });

  it("saves own changes the engine has not handed over yet, also when editing alone", () => {
    expect(autosaveDelay(initialProgress, true)).toBe(AUTOSAVE_DELAY.author);
  });
});

describe("der Server kündigt sein Ende an", () => {
  const closing = { type: "schreibzeug:closing" };
  const ahead = { seen: 3, saved: 1, closing: true };

  it("merkt es sich, bis der Editor wieder verbunden ist", () => {
    const state = { ...initialCoreState, session: { ...initialProgress, seen: 3 } };
    const told = reduceCore(state, { type: "message", json: JSON.stringify(closing) });
    expect(told.session).toEqual({ seen: 3, saved: 0, lastAuthor: null, closing: true });
    const lost = reduceCore(told, { type: "connected", value: false });
    expect(lost.session.closing).toBe(true);
    const back = reduceCore(lost, { type: "connected", value: true });
    expect(back.session).toEqual({ seen: 3, saved: 0, lastAuthor: null, closing: false });
  });

  it("speichert sofort, die anderen erst, wenn der Autor der letzten Änderung es nicht getan hat", () => {
    expect(autosaveDelay({ ...ahead, lastAuthor: "me" }, false)).toBe(0);
    expect(autosaveDelay({ ...ahead, lastAuthor: null }, false)).toBe(0);
    const others = autosaveDelay({ ...ahead, lastAuthor: "other" }, false) as number;
    // Der Server wartet höchstens fünf Sekunden (apps/server shutdown.ts); Speichern braucht den Rest.
    expect(others).toBeGreaterThanOrEqual(1_000);
    expect(others).toBeLessThanOrEqual(2_000);
  });

  it("speichert nichts, wenn eine Version schon alles hält", () => {
    expect(autosaveDelay({ ...ahead, saved: 3, lastAuthor: "me" }, false)).toBeNull();
  });
});
