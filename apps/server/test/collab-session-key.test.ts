import { collabMessageSchema, type SessionSave } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { letIn } from "./switching";

const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
const ANNA = { id: "anna", name: "Anna" };
const BEN = { id: "ben", name: "Ben" };

const auth = (user: string) => ({ type: "auth", user: { id: user }, openCmd: { url: `blob:${user}` } });
const change = (changes: string[]) => ({
  type: "saveChanges",
  changes: JSON.stringify(changes),
  startSaveChanges: true,
  endSaveChanges: true,
});

/** A hub over FILE at version 5, for anyone; `join` keeps what the connection is sent. */
const setup = () => {
  const hub = createHub({ access: async () => ({ version: 5, role: "edit" }) });
  const join = async (user = ANNA) => {
    const messages: Array<Record<string, unknown>> = [];
    const id = (await hub.open(FILE, user, (message) => messages.push(message))) as string;
    hub.message(id, auth(user.id));
    letIn(hub, FILE);
    return { id, messages, key: messages[0]?.key as string };
  };
  return { hub, join };
};

/** What an editor of the session `key` sends with a save of the first `index` changes. */
const saveOf = (key: string, index: number): SessionSave => ({ baseVersion: 5, index, key });

describe("the key of a shared session", () => {
  it("does not let a save from an earlier session at the same version mark the open one as saved", async () => {
    // Anna has the file open in session 1 (version 5); her connection is gone.
    const before = setup();
    const anna = await before.join(ANNA);
    before.hub.close(anna.id);

    // The server restarts. Ben opens the file: session 2, at version 5 as well, three changes.
    const { hub, join } = setup();
    const ben = await join(BEN);
    hub.message(ben.id, change(["b1", "b2", "b3"]));

    // Anna's tab saves its copy. It may be the only one of her changes, so it is stored, but as a
    // version from outside: Ben's changes are in no version, and his editor must go on saving.
    const annas = saveOf(anna.key, 40);
    const heard = ben.messages.length;
    expect(hub.begin(FILE, annas)).toBe(true);
    hub.stored(FILE, 6, annas);
    expect(hub.session(FILE)?.savedIndex).toBe(0);
    expect(ben.messages.slice(heard)).toEqual([]);

    // Ben's own save is the session's.
    const bens = saveOf(ben.key, 3);
    expect(hub.begin(FILE, bens)).toBe(true);
    hub.stored(FILE, 7, bens);
    expect(hub.session(FILE)?.savedIndex).toBe(3);
    expect(ben.messages.at(-1)).toEqual({ type: "schreibzeug:saved", index: 3, length: 3, cuts: 0 });
  });

  it("reaches the editor in messages that fit the shared schema, field for field", async () => {
    const { hub, join } = setup();
    const { id, messages, key } = await join();
    hub.message(id, change(["a1"]));
    hub.stored(FILE, 6, saveOf(key, 1));
    const own = messages.filter(({ type }) => String(type).startsWith("schreibzeug:"));
    expect(own).toEqual([
      { type: "schreibzeug:session", baseVersion: 5, key },
      { type: "schreibzeug:saved", index: 0, length: 0, cuts: 0 },
      { type: "schreibzeug:saved", index: 1, length: 1, cuts: 0 },
    ]);
    expect(own.map((message) => collabMessageSchema.parse(message))).toEqual(own);
  });

  it("is new for every session, and stays with one an editor can restore into", async () => {
    const { hub, join } = setup();
    const anna = await join(ANNA);
    expect(anna.key).toMatch(/^[0-9a-f-]{36}$/);
    const ben = await join(BEN);
    expect(ben.key).toBe(anna.key);

    // Nothing unsaved: the session ends, and Anna's engine may restore into the next one, at the
    // same version. Her saves carry the key she joined with, so the next session keeps it.
    hub.close(anna.id);
    hub.close(ben.id);
    expect(hub.session(FILE)).toBeUndefined();
    const back = await join(ANNA);
    expect(back.key).toBe(anna.key);
    hub.message(back.id, change(["a1"]));
    hub.stored(FILE, 6, saveOf(anna.key, 1));
    expect(hub.session(FILE)?.savedIndex).toBe(1);

    // After a restart the relay knows no session: the next one gets a new key.
    const restarted = setup();
    expect((await restarted.join(ANNA)).key).not.toBe(anna.key);
  });
});
