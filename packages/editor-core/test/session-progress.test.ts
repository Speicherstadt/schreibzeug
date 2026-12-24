import { describe, expect, it } from "vitest";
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
    expect(read([{ type: "authChanges", changes: [1, 2] }])).toEqual({ seen: 2, saved: 0, lastAuthor: null });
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
  const ahead = (lastAuthor: SessionProgress["lastAuthor"]) => ({ seen: 3, saved: 1, lastAuthor });

  it("has nothing to save when the stored version holds everything and nothing is pending", () => {
    expect(isAhead({ seen: 2, saved: 2, lastAuthor: "me" })).toBe(false);
    expect(autosaveDelay({ seen: 2, saved: 2, lastAuthor: "me" }, false)).toBeNull();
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
