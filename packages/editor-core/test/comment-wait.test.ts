import { describe, expect, it } from "vitest";
import { waitForUnlock } from "../src/comment-wait";
import { createCommentCommands, readComment, writeComment } from "../src/comments";
import type { CommentApi, EngineCommentData } from "../src/engine-types";
import type { Comment } from "../src/state";
import { fakeCommentData } from "./fake-engine";

/** Zählt wie common/CollaborativeEditingBase.js. */
const fakeLock = () => {
  const state = { count: 0 };
  return {
    Get_GlobalLock: () => state.count > 0,
    Set_GlobalLock: (isLocked: boolean) => {
      state.count = Math.max(0, state.count + (isLocked ? 1 : -1));
    },
  };
};

const entry = (text: string) => ({ authorId: "u1", author: "Anna", text, time: 0 });

/** Eine Engine, die Änderungen ablehnt, solange sie gesperrt ist. */
const open = () => {
  const lock = fakeLock();
  const comments = new Map<string, Comment>([
    ["c1", { id: "c1", ...entry("Frage"), quote: null, resolved: false, guid: "", replies: [] }],
  ]);
  const api = {
    asc_changeComment: (id: string, data: EngineCommentData) => {
      if (!lock.Get_GlobalLock()) comments.set(id, readComment(id, data, 0));
    },
    asc_removeComment: (id: string) => {
      if (!lock.Get_GlobalLock()) comments.delete(id);
    },
  } as unknown as CommentApi;
  const commands = createCommentCommands(
    api,
    () => [...comments.values()],
    { id: "u2", name: "Ben" },
    fakeCommentData,
    () => 0,
    undefined,
    waitForUnlock(() => lock),
  );
  const replies = () => comments.get("c1")?.replies.map(({ text }) => text);
  return { lock, comments, commands, replies };
};

describe("waitForUnlock", () => {
  it("does at once what the engine takes now", () => {
    const { commands, replies } = open();
    commands.reply("c1", "Antwort");
    expect(replies()).toEqual(["Antwort"]);
  });

  it("answers once the engine is free, below what others wrote meanwhile", async () => {
    const { lock, comments, commands, replies } = open();
    lock.Set_GlobalLock(true);
    lock.Set_GlobalLock(true);
    commands.reply("c1", "Von Ben");
    const { id, ...question } = comments.get("c1") as Comment;
    const others = writeComment(fakeCommentData, { ...question, replies: [entry("Von Anna")] }, 0);
    comments.set(id, readComment(id, others, 0));
    lock.Set_GlobalLock(false);
    await Promise.resolve();
    expect(replies()).toEqual(["Von Anna"]);
    lock.Set_GlobalLock(false);
    await Promise.resolve();
    expect(replies()).toEqual(["Von Anna", "Von Ben"]);
  });

  it("keeps the order of several commands", async () => {
    const { lock, comments, commands, replies } = open();
    lock.Set_GlobalLock(true);
    commands.reply("c1", "Eins");
    commands.setResolved("c1", true);
    lock.Set_GlobalLock(false);
    commands.reply("c1", "Zwei");
    await Promise.resolve();
    expect(replies()).toEqual(["Eins", "Zwei"]);
    expect(comments.get("c1")?.resolved).toBe(true);
    lock.Set_GlobalLock(true);
    commands.remove("c1");
    lock.Set_GlobalLock(false);
    await Promise.resolve();
    expect(comments.size).toBe(0);
  });

  it("does nothing to a comment that others deleted meanwhile", async () => {
    const { lock, comments, commands } = open();
    lock.Set_GlobalLock(true);
    commands.reply("c1", "Zu spät");
    comments.clear();
    lock.Set_GlobalLock(false);
    await Promise.resolve();
    expect(comments.size).toBe(0);
  });

  it("finds a lock that the engine makes only when the document loads", async () => {
    const loaded: { lock?: ReturnType<typeof fakeLock> } = {};
    const done: string[] = [];
    const whenUnlocked = waitForUnlock(() => loaded.lock);
    whenUnlocked(() => done.push("vorher"));
    loaded.lock = fakeLock();
    loaded.lock.Set_GlobalLock(true);
    whenUnlocked(() => done.push("gesperrt"));
    expect(done).toEqual(["vorher"]);
    loaded.lock.Set_GlobalLock(false);
    await Promise.resolve();
    expect(done).toEqual(["vorher", "gesperrt"]);
  });
});
