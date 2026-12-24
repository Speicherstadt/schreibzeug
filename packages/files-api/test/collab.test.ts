import { describe, expect, it } from "vitest";
import { closingAnswerSchema, collabMessageSchema } from "../src/index";

const read = (value: unknown) => collabMessageSchema.safeParse(value).data;

// Die beiden Nachrichten, wie docs/collaboration.md sie nennt („Joining a session“, „Saving“).
describe("closingAnswerSchema", () => {
  it("reads whether the editor has something left to save, and nothing else", () => {
    const answer = { type: "schreibzeug:closing", pending: true };
    expect(closingAnswerSchema.safeParse({ ...answer, later: 1 }).data).toEqual(answer);
    expect(closingAnswerSchema.safeParse({ type: "schreibzeug:closing" }).success).toBe(false);
    expect(closingAnswerSchema.safeParse({ type: "saveChanges", pending: true }).success).toBe(false);
  });
});

describe("collabMessageSchema", () => {
  it("reads the start of a session and the index of a save", () => {
    const session = { type: "schreibzeug:session", baseVersion: 3, key: "key-1" };
    const saved = { type: "schreibzeug:saved", index: 0 };
    expect(read(session)).toEqual(session);
    expect(read(saved)).toEqual(saved);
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
      { type: "schreibzeug:saved", index: -1 },
      { type: "schreibzeug:saved", index: 1.5 },
      null,
      "schreibzeug:saved",
    ];
    for (const value of refused) expect(read(value)).toBeUndefined();
  });
});
