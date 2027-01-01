import { describe, expect, it } from "vitest";
import { collabMessageSchema } from "../src/index";

const read = (value: unknown) => collabMessageSchema.safeParse(value).data;

// Die Nachrichten, wie docs/internals/collaboration-protocol.md und docs/internals/collaboration-saving.md sie nennen („Joining a session“, „Saving“, „Stopping the server“).
describe("collabMessageSchema", () => {
  it("reads the start of a session and the index of a save", () => {
    const session = { type: "schreibzeug:session", baseVersion: 3, key: "key-1" };
    const saved = { type: "schreibzeug:saved", index: 0 };
    expect(read(session)).toEqual(session);
    expect(read(saved)).toEqual(saved);
  });

  it("reads that the newest version no longer fits a log cut by an undo", () => {
    const outdated = { type: "schreibzeug:saved", index: -1, length: 0, cuts: 1 };
    expect(read(outdated)).toEqual(outdated);
  });

  it("reads that the server is shutting down, with or without a turn to save", () => {
    const asked = { type: "schreibzeug:closing", saveAfter: 2_000 };
    expect(read(asked)).toEqual(asked);
    expect(read({ type: "schreibzeug:closing" })).toEqual({ type: "schreibzeug:closing" });
  });

  it("accepts fields it does not know: a newer server may send more", () => {
    expect(read({ type: "schreibzeug:session", baseVersion: 3, key: "k", region: "eu" })).toMatchObject({
      baseVersion: 3,
      key: "k",
    });
    expect(read({ type: "schreibzeug:saved", index: 2, version: 7 })).toMatchObject({ index: 2 });
  });

  it("refuses sdkjs's messages, types it does not know and fields that are missing or wrong", () => {
    const refused = [
      { type: "cursor" },
      { type: "schreibzeug:later" },
      { type: "schreibzeug:session", baseVersion: 3 },
      { type: "schreibzeug:session", baseVersion: "3", key: "k" },
      { type: "schreibzeug:saved" },
      { type: "schreibzeug:saved", index: -2 },
      { type: "schreibzeug:saved", index: 1.5 },
      { type: "schreibzeug:closing", saveAfter: -1 },
      null,
      "schreibzeug:saved",
    ];
    for (const value of refused) expect(read(value)).toBeUndefined();
  });
});
