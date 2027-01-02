import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import {
  createSession,
  disconnect,
  markSaved,
  type Outgoing,
  RESTORE_CODE,
  receive,
  type Session,
} from "../src/collab/session";
import { letIn, switchAll } from "./switching";

const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
const NOW = 1_800_000_000_000;

const auth = (user: string, extra: Record<string, unknown> = {}) => ({
  type: "auth",
  user: { id: user, username: user.toUpperCase() },
  openCmd: { url: `blob:${user}` },
  ...extra,
});

const viewer = (user: string) => auth(user, { mode: "view" });

/** A save that stored the first `index` changes, as its upload tells the hub (saves.ts `stored`). */
const STORED = "test:stored";
const stored = (index: number): [string, Record<string, unknown>] => ["", { type: STORED, index }];

/**
 * Runs messages through the session like the hub, keeping what each step sent. Nach einer Anmeldung
 * stellen die um, die das müssen (switching.ts); was dabei gesendet wird, zählt zum selben Schritt.
 */
const run = (
  steps: Array<[string, Record<string, unknown>]>,
  start: Session = createSession(FILE, 3, "key-1"),
) =>
  steps.reduce(
    ({ session, log }, [connection, data], index) => {
      const step =
        data.type === STORED
          ? markSaved(session, { index: Number(data.index) })
          : receive(session, connection, data as { type: string }, NOW + index * 1000);
      const all = data.type === "auth" ? switchAll(step, NOW + index * 1000) : step;
      return { session: all.session, log: [...log, { connection, out: all.out }] };
    },
    { session: start, log: [] as Array<{ connection: string; out: Outgoing[] }> },
  );

const types = (out: Outgoing[]) => out.map(({ to, message }) => `${to}:${String(message.type)}`);

describe("collaboration session", () => {
  const change = (connection: string, changes: string[]): [string, Record<string, unknown>] => [
    connection,
    { type: "saveChanges", changes: JSON.stringify(changes), startSaveChanges: true, endSaveChanges: true },
  ];

  it("ends a save without changes and gives back the locks, to the client and to the others", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["a", { type: "getLock", block: ["p1"] }],
      ["a", { type: "unLockDocument", isSave: true, releaseLocks: true }],
    ]);
    expect(types(log[3]?.out ?? [])).toEqual(["self:releaseLock", "others:releaseLock", "self:unSaveLock"]);
    expect(log[3]?.out.at(-1)?.message).toEqual({
      type: "unSaveLock",
      index: -1,
      time: -1,
      syncChangesIndex: -1,
    });
  });

  it("tells an engine where the images it got by name in a change are", () => {
    const { log } = run([
      ["a", auth("anna")],
      [
        "a",
        { type: "rpc", responseKey: 7, data: { type: "pathurls", data: ["media/abc.png", "theme1/x.png"] } },
      ],
    ]);
    expect(log[1]?.out).toEqual([
      {
        to: "self",
        message: {
          type: "rpc",
          responseKey: 7,
          data: { type: "pathurls", status: "ok", data: [`/api/files/${FILE}/media/abc.png`, ""] },
        },
      },
    ]);
  });

  it("sends spreadsheet locks to a newcomer as a list", () => {
    const sheetAuth = (user: string) => ({ ...auth(user), editorType: 1 });
    const block = {
      guid: "g1",
      sheetId: "1",
      type: 1,
      subType: null,
      rangeOrObjectId: { c1: 0, r1: 0, c2: 0, r2: 0 },
    };
    const { log } = run([
      ["a", sheetAuth("anna")],
      ["a", { type: "getLock", block: [block] }],
      ["b", sheetAuth("ben")],
    ]);
    const authMessage = log[2]?.out.find(({ message }) => message.type === "auth")?.message;
    expect(authMessage?.locks).toEqual([{ time: expect.any(Number), user: "anna1", block }]);
  });

  it("tells everyone how much of the log the newest stored version holds, also less than before", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      change("a", ["c1", "c2", "c3"]),
      stored(3),
      stored(1), // a slower save, stored after the first one: the newest version lacks c2 and c3
    ]);
    expect(log[3]?.out).toEqual([
      { to: "all", message: { type: "schreibzeug:saved", index: 3, length: 3, cuts: 0 } },
    ]);
    expect(log[4]?.out[0]?.message).toMatchObject({ type: "schreibzeug:saved", index: 1 });
    expect(session.savedIndex).toBe(1);
    // An index past the log counts as the whole log.
    expect(run([["a", auth("anna")], change("a", ["c1"]), stored(99)]).session.savedIndex).toBe(1);
  });

  it("ignores a saved message from a client: the upload tells what is stored", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      change("a", ["c1"]),
      ["a", { type: "schreibzeug:saved", index: 1 }],
    ]);
    expect(log[2]?.out).toEqual([]);
    expect(session.savedIndex).toBe(0);
  });

  it("tells someone joining later how much is stored", () => {
    const { log } = run([["a", auth("anna")], change("a", ["c1"]), stored(1), ["b", viewer("ben")]]);
    expect(log[3]?.out.at(-1)?.message).toEqual({
      type: "schreibzeug:saved",
      index: 1,
      length: 1,
      cuts: 0,
    });
  });

  it("forgets a save for changes that are sent again", () => {
    const { session } = run([
      ["a", auth("anna")],
      change("a", ["c1", "c2"]),
      stored(2),
      [
        "a",
        {
          type: "saveChanges",
          changes: JSON.stringify(["c2"]),
          startSaveChanges: true,
          endSaveChanges: true,
          deleteIndex: 1,
        },
      ],
    ]);
    // The stored version holds the first c2, which is no longer in the log (OUTDATED).
    expect(session.savedIndex).toBe(-1);
  });

  it("tells the others what an undo took back before it sends the new changes", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["b", auth("ben", { mode: "view" })],
      change("a", ["c1", "c2", "c3"]),
      [
        "a",
        {
          type: "saveChanges",
          changes: JSON.stringify(["n1", "n2"]),
          startSaveChanges: true,
          endSaveChanges: true,
          deleteIndex: 1,
        },
      ],
    ]);
    const sent = log[3]?.out.filter(({ to }) => to === "others").map(({ message }) => message);
    // Von Hand gerechnet: Von drei Änderungen bleibt eine, mit den zwei neuen sind es wieder drei.
    expect(
      sent?.map(({ type, changes, changesIndex, endSaveChanges }) => ({
        type,
        added: (changes as unknown[]).length,
        changesIndex,
        endSaveChanges,
      })),
    ).toEqual([
      { type: "saveChanges", added: 0, changesIndex: 1, endSaveChanges: true },
      { type: "saveChanges", added: 2, changesIndex: 3, endSaveChanges: true },
    ]);
  });

  it("tells everyone what an undo took back when someone else joins before it was sent", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["b", auth("ben", { mode: "view" })],
      change("a", ["c1", "c2", "c3"]),
      ["a", { type: "unLockDocument", deleteIndex: 1 }],
    ]);
    expect(log[3]?.out).toMatchObject([
      { to: "all", message: { type: "saveChanges", changes: [], changesIndex: 1, endSaveChanges: true } },
      { to: "all", message: { type: "schreibzeug:saved", index: 0, length: 1, cuts: 1 } },
    ]);
  });

  it("lets a client in with the changes so far, the session and the file to open", () => {
    const { session, log } = run([["a", auth("anna")]]);
    expect(types(log[0]?.out ?? [])).toEqual([
      "self:authChanges",
      "self:auth",
      "self:documentOpen",
      "others:connectState",
      "self:schreibzeug:saved",
    ]);
    expect(log[0]?.out[2]?.message).toMatchObject({ data: { data: { "Editor.bin": "blob:anna" } } });
    expect(session.participants).toMatchObject([
      { id: "anna1", idOriginal: "anna", username: "ANNA", indexUser: 1 },
    ]);
  });

  it("appends changes, sends them to the others and tells the sender where they went", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      [
        "a",
        {
          type: "saveChanges",
          changes: JSON.stringify(["c1", "c2"]),
          startSaveChanges: true,
          endSaveChanges: true,
        },
      ],
    ]);
    const out = log[2]?.out ?? [];
    expect(types(out)).toEqual(["others:saveChanges", "self:unSaveLock"]);
    expect(out[0]?.message).toMatchObject({
      changesIndex: 2,
      changes: [
        { change: '"c1"', user: "anna1", useridoriginal: "anna" },
        { change: '"c2"', user: "anna1" },
      ],
    });
    expect(out[1]?.message).toMatchObject({ index: 0, syncChangesIndex: 2 });
    expect(session.changes).toHaveLength(2);
  });

  it("gives a later client every change since the session began", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["a", { type: "saveChanges", changes: '["c1"]', startSaveChanges: true, endSaveChanges: true }],
      ["b", viewer("ben")],
    ]);
    expect(log[2]?.out[0]?.message).toMatchObject({ type: "authChanges", changes: [{ change: '"c1"' }] });
    expect(log[2]?.out[1]?.message).toMatchObject({ indexUser: 2 });
  });

  it("takes changes only once that an engine sends again after it missed the answer", () => {
    // sdkjs common/docscoapi.js: Riss die Verbindung während `saveChanges`, schickt sie dieselben Änderungen
    // nach dem Beitritt noch einmal (_onServerClose, _reSaveChanges), ohne zu wissen, ob sie ankamen. Zu
    // zweit nennt sie dabei keinen `deleteIndex` (word/Editor/CollaborativeEditing.js Send_Changes).
    const { session: two } = run([
      ["c1", auth("anna")],
      ["c2", auth("ben")],
    ]);
    const batch = (changes: string[]) => ({
      type: "saveChanges",
      changes: JSON.stringify(changes),
      startSaveChanges: true,
      endSaveChanges: true,
      deleteIndex: null,
      releaseLocks: true,
    });
    const first = receive(two, "c1", batch(["a", "b"]), NOW).session;
    const arrived = receive(first, "c1", batch(["c", "d"]), NOW).session;
    // Vor dem Senden fragt sie und nennt die Länge, die sie zuletzt hörte (askSaveChanges).
    const back = receive(arrived, "c3", auth("anna", { sessionId: "c1" }), NOW).session;
    const resent = receive(back, "c3", { type: "isSaveLock", syncChangesIndex: 2 }, NOW).session;
    const twice = receive(resent, "c3", { ...batch(["c", "d"]), reSave: 2 }, NOW);
    expect(twice.session.changes.map(({ change }) => change)).toEqual(['"a"', '"b"', '"c"', '"d"']);
    expect(twice.out.filter(({ message }) => message.type === "saveChanges")).toEqual([]);
    expect(twice.out).toContainEqual({
      to: "self",
      message: { type: "unSaveLock", index: 2, time: NOW, syncChangesIndex: 4 },
    });
    // Dieselbe Änderung von jemand anderem, oder ohne `reSave`, ist eine neue.
    expect(
      receive(twice.session, "c2", { ...batch(["c", "d"]), reSave: 2 }, NOW).session.changes,
    ).toHaveLength(6);
    expect(receive(twice.session, "c3", batch(["c", "d"]), NOW).session.changes).toHaveLength(6);
  });

  it("answers a partial save without releasing anything", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["a", { type: "saveChanges", changes: '["c1"]', startSaveChanges: true, endSaveChanges: false }],
    ]);
    expect(types(log[1]?.out ?? [])).toEqual(["others:saveChanges", "self:savePartChanges"]);
  });

  it("grants locks, tells everyone, and frees them with the save that asks for it", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      ["a", { type: "getLock", block: ["p1", { guid: "p2" }] }],
      ["a", { type: "saveChanges", changes: "[]", endSaveChanges: true, releaseLocks: true }],
    ]);
    expect(log[1]?.out[0]).toMatchObject({
      to: "all",
      message: { type: "getLock", locks: { p1: { user: "anna1" }, p2: {} } },
    });
    expect(log[2]?.out[0]?.message).toMatchObject({ locks: [{ block: "p1" }, { block: { guid: "p2" } }] });
    expect(session.locks).toEqual({});
  });

  it("gives a saved lock back to its holder too, before the save ends", () => {
    // Ben's question carried Anna's lock to her after her save had dropped it (docscoapi.js saveChanges).
    const { log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["a", { type: "getLock", block: ["p1"] }],
      ["b", { type: "getLock", block: ["p2"] }],
      ["a", { type: "saveChanges", changes: '["c1"]', endSaveChanges: true, releaseLocks: true }],
    ]);
    expect(types(log[4]?.out ?? [])).toEqual(["others:saveChanges", "self:releaseLock", "self:unSaveLock"]);
    expect(log[4]?.out[1]?.message).toMatchObject({ locks: [{ block: "p1", user: "anna1" }] });
  });

  it("frees a lock nothing was changed under as one without changes, also for the others", () => {
    // Nach einer fremden Zeile speichert eine Tabelle auch ohne eigene Änderung, nur wohin die Zeilen rückten
    // (cell/api.js _onSaveChanges). Mit `saveChanges` frei, wartete Annas Engine auf Änderungen, die nie kommen,
    // und ließe sie dort nicht schreiben (cell/api.js onLocksReleased, #783).
    const { session, log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["b", { type: "getLock", block: [{ guid: "B2" }] }],
      [
        "b",
        {
          type: "saveChanges",
          changes: "[]",
          startSaveChanges: true,
          endSaveChanges: true,
          deleteIndex: null,
          releaseLocks: true,
          excelAdditionalInfo: '{"indexCols":null,"indexRows":{}}',
        },
      ],
    ]);
    expect(session.locks).toEqual({});
    const [saved, released] = log[3]?.out ?? [];
    expect(saved).toMatchObject({ to: "others", message: { type: "saveChanges", changes: [], locks: [] } });
    expect(released).toMatchObject({
      to: "all",
      message: { type: "releaseLock", locks: [{ block: { guid: "B2" }, user: "ben2" }] },
    });
  });

  it("keeps the lock with the changes made under it, for the others to take both together", () => {
    // Wie die Engine sendet, in einem Teil (common/docscoapi.js saveChanges). Mit `releaseLock` wäre die Zelle bei
    // Anna frei, bevor ihre Engine Bens Wert übernimmt, und sie schriebe darüber (cell/api.js onLocksReleased, #783).
    const { log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["b", { type: "getLock", block: [{ guid: "B2" }] }],
      [
        "b",
        {
          type: "saveChanges",
          changes: JSON.stringify(["7"]),
          startSaveChanges: true,
          endSaveChanges: true,
          deleteIndex: null,
          releaseLocks: true,
        },
      ],
    ]);
    const locks = [{ block: { guid: "B2" }, user: "ben2" }];
    expect(log[3]?.out).toMatchObject([
      { to: "others", message: { type: "saveChanges", changes: [{ change: '"7"' }], locks } },
      { to: "self", message: { type: "releaseLock", locks } },
      { to: "self", message: { type: "unSaveLock" } },
    ]);
  });

  it("passes cursors on to the others", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["a", { type: "cursor", cursor: "1;2;3" }],
    ]);
    expect(log[1]?.out).toEqual([
      {
        to: "others",
        message: {
          type: "cursor",
          messages: [{ cursor: "1;2;3", time: NOW + 1000, user: "anna1", useridoriginal: "anna" }],
        },
      },
    ]);
  });

  it("restores a returning client when nobody else changed anything meanwhile", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["a", { type: "saveChanges", changes: '["c1"]', startSaveChanges: true, endSaveChanges: true }],
      [
        "b2",
        auth("ben", {
          sessionId: "b",
          user: { id: "ben", username: "BEN", indexUser: 2 },
          lastOtherSaveTime: NOW + 2000,
          block: ["p9"],
        }),
      ],
    ]);
    expect(types(log[3]?.out ?? []).slice(0, 5)).toEqual([
      "self:auth",
      "self:connectState", // damit ihre Engine umstellt (collab-join.test.ts)
      "others:connectState",
      "others:getLock",
      "self:schreibzeug:saved",
    ]);
    expect(session.participants.map((p) => [p.connectionId, p.id])).toEqual([
      ["a", "anna1"],
      ["b2", "ben2"],
    ]);
    expect(session.locks.p9).toMatchObject({ user: "ben2" });
  });

  it("sends a returning client away when someone changed the document meanwhile", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["a", { type: "saveChanges", changes: '["c1"]', startSaveChanges: true, endSaveChanges: true }],
      ["b2", auth("ben", { sessionId: "b", user: { id: "ben", indexUser: 2 }, lastOtherSaveTime: 0 })],
    ]);
    expect(log[3]?.out).toEqual([
      {
        to: "self",
        message: { type: "error", description: "Restore error. Document modified.", code: RESTORE_CODE },
      },
    ]);
  });

  it("sends a client away that comes back to a session which never gave out its id", () => {
    const { log } = run([
      ["a", auth("anna")],
      ["b2", auth("ben", { sessionId: "b", user: { id: "ben", indexUser: 1 }, lastOtherSaveTime: 0 })],
    ]);
    expect(log[1]?.out).toEqual([
      {
        to: "self",
        message: { type: "error", description: "Restore error. Session ended.", code: RESTORE_CODE },
      },
    ]);
  });

  it("gives a returning client the index it was given, whatever it announces, and moves no counter", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      ["b", auth("ben", { mode: "view" })],
      ["b2", auth("ben", { sessionId: "b", user: { id: "ben", indexUser: 2 ** 53 }, mode: "view" })],
      ["c", auth("carl")],
    ]);
    expect(log[2]?.out[0]?.message).toMatchObject({ type: "auth", indexUser: 2 });
    expect(log[3]?.out.map(({ message }) => message)).toContainEqual(
      expect.objectContaining({ type: "auth", indexUser: 3 }),
    );
    expect(session.participants.map((p) => p.id)).toEqual(["anna1", "ben2", "carl3"]);
    expect(session.nextIndexUser).toBe(4);
  });

  it("sends away a client that comes back with a session id given to another account", () => {
    const { session, log } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["b2", auth("ben", { sessionId: "a", user: { id: "ben" }, lastOtherSaveTime: 0 })],
    ]);
    expect(log[2]?.out).toEqual([
      {
        to: "self",
        message: { type: "error", description: "Restore error. Session ended.", code: RESTORE_CODE },
      },
    ]);
    expect(session.participants.map((p) => p.id)).toEqual(["anna1", "ben2"]);
  });

  it("leaves a text lock someone took meanwhile to them when its former holder returns", () => {
    const { session: held } = run([
      ["a", auth("anna")],
      ["b", auth("ben")],
      ["b", { type: "getLock", block: ["p1"] }],
    ]);
    const { session } = run(
      [
        ["a", { type: "getLock", block: ["p1"] }],
        ["b2", auth("ben", { sessionId: "b", user: { id: "ben", indexUser: 2 }, block: ["p1"] })],
      ],
      disconnect(held, "b", NOW).session,
    );
    expect(session.locks.p1).toMatchObject({ user: "anna1" });
    expect(session.participants.map((p) => p.id)).toEqual(["anna1", "ben2"]);
  });

  it("sends a returning spreadsheet client away when a block it held is someone else's now", () => {
    const block = (guid: string) => ({
      guid,
      sheetId: "1",
      type: 1,
      subType: null,
      rangeOrObjectId: { c1: 0, r1: 0, c2: 3, r2: 3 },
    });
    const { session: left } = run([
      ["a", auth("anna", { editorType: 1 })],
      ["b", auth("ben", { editorType: 1 })],
    ]);
    const { session, log } = run(
      [
        ["a", { type: "getLock", block: [block("ga")] }],
        [
          "b2",
          auth("ben", {
            editorType: 1,
            sessionId: "b",
            user: { id: "ben", indexUser: 2 },
            block: [block("gb"), block("ga")],
          }),
        ],
      ],
      disconnect(left, "b", NOW).session,
    );
    expect(log[1]?.out).toEqual([
      {
        to: "self",
        message: { type: "error", description: "Restore error. Locks not checked.", code: RESTORE_CODE },
      },
    ]);
    expect(session.locks).toEqual({ ga: expect.objectContaining({ user: "anna1" }) });
  });
});

describe("collaboration hub", () => {
  const ANNA = { id: "anna", name: "Anna" };
  const BEN = { id: "ben", name: "Ben" };

  /** `editors` may edit FILE, at version 3 unless `stored` moves on; `viewers` may look at it. */
  /** `editors` may edit FILE, at version 3 unless `stored` moves on; `viewers` may look at it. */
  const setup = (editors: string[] = ["anna", "ben"], viewers: string[] = [], stored = { version: 3 }) => {
    const hub = createHub({
      access: async (id, userId) => {
        if (id !== FILE) return null;
        if (editors.includes(userId)) return { version: stored.version, role: "edit" };
        return viewers.includes(userId) ? { version: stored.version, role: "view" } : null;
      },
      now: () => NOW,
    });
    const join = async (user = ANNA) => {
      const messages: Array<Record<string, unknown>> = [];
      const id = await hub.open(FILE, user, (message) => messages.push(message));
      return { id: id as string, messages };
    };
    // Die Engines stellen um, sobald sich jemand anmeldet; ums Warten geht es in collab-join.test.ts.
    const message: typeof hub.message = (id, data) => {
      hub.message(id, data);
      if (data.type === "auth") letIn(hub, FILE);
    };
    return { hub: { ...hub, message }, join };
  };

  it("tells a new connection which version to open, then sends the license", async () => {
    const { join } = setup();
    const { messages } = await join();
    expect(messages).toEqual([
      { type: "schreibzeug:session", baseVersion: 3, key: expect.any(String) },
      expect.objectContaining({ type: "license" }),
    ]);
  });

  it("refuses someone without access, also to a session that is already open", async () => {
    const { hub, join } = setup(["anna"]);
    await join(ANNA);
    expect(await hub.open(FILE, BEN, () => {})).toBeNull();
  });

  it("takes the user from the server's session, not from what the engine announces", async () => {
    const { hub, join } = setup();
    const anna = await join(ANNA);
    hub.message(anna.id, auth("mallory"));
    expect(hub.session(FILE)?.participants).toMatchObject([{ idOriginal: "anna", username: "Anna" }]);
  });

  it("delivers to the right connections and ends the session with the last one", async () => {
    const { hub, join } = setup();
    const a = await join(ANNA);
    const b = await join(BEN);
    hub.message(a.id, auth("anna"));
    hub.message(b.id, auth("ben"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    expect(b.messages.map((m) => m.type)).toContain("saveChanges");
    expect(a.messages.filter((m) => m.type === "saveChanges")).toEqual([]);

    hub.stored(FILE, 4, { baseVersion: 3, index: 1 });

    hub.close(a.id);
    expect(b.messages.at(-1)).toMatchObject({ type: "connectState", participants: [{ id: "ben2" }] });
    hub.close(b.id);
    expect(hub.session(FILE)).toBeUndefined();
  });

  it("keeps changes no version holds after the last one leaves, for whoever comes next", async () => {
    const { hub, join } = setup();
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    hub.close(a.id); // the connection drops before Anna's editor saved

    const back = await join(ANNA);
    expect(back.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 3,
      key: expect.any(String),
    });
    hub.message(back.id, auth("anna", { sessionId: a.id, user: { indexUser: 1 }, lastOtherSaveTime: 0 }));
    expect(back.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({
      type: "auth",
    });

    const b = await join(BEN);
    hub.message(b.id, auth("ben"));
    hub.message(back.id, { type: "unLockDocument", unlock: true }); // Annas Engine stellt um
    expect(b.messages.find((m) => m.type === "authChanges")?.changes).toMatchObject([{ change: '"c1"' }]);
  });

  it("opens a version stored while a kept session waited, not the session's older one", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    hub.close(a.id); // c1 is unsaved: the session is kept
    await Promise.resolve();
    stored.version = 4; // a version restored, or an upload, meanwhile

    const next = await join(ANNA);
    expect(next.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 4,
      key: expect.any(String),
    });
    hub.message(next.id, auth("anna"));
    expect(next.messages.find((m) => m.type === "authChanges")?.changes).toEqual([]);
  });

  /** Anna sends c1 and c2, her connection drops, then her save of c1 lands as version 4. */
  const lateSave = async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    for (const change of ["c1", "c2"]) {
      hub.message(a.id, {
        type: "saveChanges",
        changes: `["${change}"]`,
        startSaveChanges: true,
        endSaveChanges: true,
      });
    }
    hub.close(a.id); // c1 and c2 unsaved: the session is kept
    stored.version = 4;
    hub.stored(FILE, 4, { baseVersion: 3, index: 1 });
    const back = await join(ANNA);
    hub.message(back.id, auth("anna", { sessionId: a.id, user: { indexUser: 1 }, lastOtherSaveTime: 0 }));
    return { hub, back };
  };

  it("keeps a session whose own save landed after the drop, and lets its editor restore", async () => {
    const { hub, back } = await lateSave();
    expect(back.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 3,
      key: expect.any(String),
    });
    expect(back.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({
      type: "auth",
    });
    expect(hub.session(FILE)?.savedIndex).toBe(1);
  });

  it("takes only saves from the session open now for its own", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    expect(hub.begin(FILE, { baseVersion: 2, index: 1 })).toBe(false);
    // A file the relay knows no session of (after a restart, say): the editor's copy is stored.
    expect(hub.begin("another-file", { baseVersion: 3, index: 1 })).toBe(true);
    hub.abandon("another-file");
    expect(hub.begin(FILE, { baseVersion: 3, index: 1 })).toBe(true);
    hub.stored(FILE, 4, { baseVersion: 3, index: 1 });
    hub.close(a.id); // everything stored: the session ends
    // A slower save of the same session, landing now, would make an older copy the newest version.
    expect(hub.begin(FILE, { baseVersion: 3, index: 0 })).toBe(false);
  });

  it("does not end a session while a save of it is under way", async () => {
    const { hub, join } = setup();
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1","c2"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    expect(hub.begin(FILE, { baseVersion: 3, index: 1 })).toBe(true); // a slow save of c1
    expect(hub.begin(FILE, { baseVersion: 3, index: 2 })).toBe(true); // a faster one of c1, c2
    hub.stored(FILE, 4, { baseVersion: 3, index: 2 });
    hub.close(a.id); // the whole log is stored, but the slow save is still coming
    hub.stored(FILE, 5, { baseVersion: 3, index: 1 }); // the newest version lacks c2
    expect(hub.session(FILE)?.savedIndex).toBe(1);
    hub.abandon(FILE); // (nothing left under way)
  });

  it("gives a fresh joiner another index than an editor restored into the next session", async () => {
    const { hub, join } = setup();
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.close(a.id); // nothing unsaved: the session ends, its ids live on for a restore
    expect(hub.session(FILE)).toBeUndefined();
    const back = await join(ANNA);
    hub.message(back.id, auth("anna", { sessionId: a.id, lastOtherSaveTime: 0 }));
    const b = await join(BEN);
    hub.message(b.id, auth("ben"));
    const restored = back.messages.find((m) => m.type === "auth");
    const fresh = b.messages.find((m) => m.type === "auth");
    expect(restored?.indexUser).toBe(1);
    expect(fresh?.indexUser).toBe(2);
  });

  it("lets an editor restore whose save landed after its connection dropped", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    expect(hub.begin(FILE, { baseVersion: 3, index: 1 })).toBe(true);
    hub.close(a.id); // the save is under way
    stored.version = 4;
    hub.stored(FILE, 4, { baseVersion: 3, index: 1 }); // it holds the whole log

    const back = await join(ANNA);
    expect(back.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 3,
      key: expect.any(String),
    });
    hub.message(back.id, auth("anna", { sessionId: a.id, user: { indexUser: 1 }, lastOtherSaveTime: 0 }));
    expect(back.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({
      type: "auth",
    });
  });

  it("takes a late save of a session that is gone for one from outside", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["a1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    hub.close(a.id); // a1 unsaved: the session is kept
    stored.version = 4; // a version restored meanwhile: the kept session is dropped at the next open
    const b = await join(BEN);
    hub.message(b.id, auth("ben"));
    hub.message(b.id, {
      type: "saveChanges",
      changes: '["b1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });

    stored.version = 5;
    hub.stored(FILE, 5, { baseVersion: 3, index: 1 }); // Anna's tab saves its old copy late
    expect(hub.session(FILE)?.savedIndex).toBe(0);
    expect(b.messages.filter((m) => m.type === "schreibzeug:saved").at(-1)).toEqual({
      type: "schreibzeug:saved",
      index: 0,
      length: 0,
      cuts: 0,
    });
  });

  it("counts what the newest version holds when a slower save lands after a faster one", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    const b = await join(BEN);
    hub.message(b.id, auth("ben"));
    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1","c2","c3"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    hub.message(b.id, {
      type: "saveChanges",
      changes: '["c4","c5"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    stored.version = 4;
    hub.stored(FILE, 4, { baseVersion: 3, index: 5 }); // Ben's save
    stored.version = 5;
    hub.stored(FILE, 5, { baseVersion: 3, index: 3 }); // Anna's, started earlier, lands later
    hub.close(a.id);
    hub.close(b.id); // c4 and c5 are in no newest version: the session is kept

    const next = await join(ANNA);
    expect(next.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 3,
      key: expect.any(String),
    });
    hub.message(next.id, auth("anna"));
    expect(next.messages.find((m) => m.type === "authChanges")?.changes).toHaveLength(5);
  });

  it("refuses a restore into a version stored from outside after the session ended", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.close(a.id); // everything stored: the session ends
    stored.version = 4; // a version restored, an upload

    const back = await join(ANNA);
    hub.message(back.id, auth("anna", { sessionId: a.id, user: { indexUser: 1 }, lastOtherSaveTime: 0 }));
    expect(back.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({
      type: "error",
    });
  });

  it("refuses a restore of someone who left before the last change of a session that ended", async () => {
    const stored = { version: 3 };
    const { hub, join } = setup(undefined, undefined, stored);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    const b = await join(BEN);
    hub.message(b.id, auth("ben"));
    hub.close(a.id); // Anna's connection drops
    hub.message(b.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    stored.version = 4;
    hub.stored(FILE, 4, { baseVersion: 3, index: 1 }); // Ben stores c1 and leaves: the session ends
    hub.close(b.id);

    const back = await join(ANNA);
    expect(back.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 4,
      key: expect.any(String),
    });
    hub.message(back.id, auth("anna", { sessionId: a.id, user: { indexUser: 1 }, lastOtherSaveTime: 0 }));
    expect(back.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({
      type: "error",
    });
    const ben = await join(BEN);
    hub.message(ben.id, auth("ben", { sessionId: b.id, user: { indexUser: 2 }, lastOtherSaveTime: 0 }));
    expect(ben.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({ type: "auth" });
  });

  it("restores someone alone whose connection dropped with everything stored", async () => {
    const { hub, join } = setup();
    const a = await join(ANNA);
    hub.message(a.id, auth("anna"));
    hub.message(a.id, { type: "getLock", block: ["p1"] });
    hub.close(a.id); // nothing unsaved: the session ends

    const back = await join(ANNA);
    expect(back.messages[0]).toEqual({
      type: "schreibzeug:session",
      baseVersion: 3,
      key: expect.any(String),
    });
    hub.message(
      back.id,
      auth("anna", { sessionId: a.id, user: { indexUser: 1 }, lastOtherSaveTime: 0, block: ["p1"] }),
    );
    expect(back.messages.find((m) => m.type === "auth" || m.type === "error")).toMatchObject({
      type: "auth",
    });
  });

  it("lets a viewer follow along but not change anything", async () => {
    const { hub, join } = setup(["anna"], ["ben"]);
    const a = await join(ANNA);
    const b = await join(BEN);
    hub.message(a.id, auth("anna"));
    hub.message(b.id, auth("ben"));
    expect(hub.session(FILE)?.participants).toMatchObject([{ view: false }, { view: true }]);

    hub.message(b.id, { type: "getLock", block: ["p1"] });
    hub.message(b.id, {
      type: "saveChanges",
      changes: '["evil"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    expect(a.messages.map((m) => m.type)).not.toContain("saveChanges");
    expect(hub.session(FILE)?.changes).toEqual([]);

    hub.message(a.id, {
      type: "saveChanges",
      changes: '["c1"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    expect(b.messages.map((m) => m.type)).toContain("saveChanges");
  });

  it("gives a returning viewer none of the locks it announces", async () => {
    const { hub, join } = setup(["anna"], ["ben"]);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna", { editorType: 1 }));
    const b = await join(BEN);
    hub.message(b.id, auth("ben"));
    hub.close(b.id);
    const back = await join(BEN);
    const block = { guid: "g1", sheetId: "1", type: 3, subType: null, rangeOrObjectId: null };
    hub.message(back.id, auth("ben", { sessionId: b.id, user: { indexUser: 2 }, block: [block] }));
    expect(back.messages.map((m) => m.type)).toContain("auth");
    expect(hub.session(FILE)?.locks).toEqual({});
  });

  it("keeps the locks of a spreadsheet strict, whatever editor a viewer names", async () => {
    const { hub, join } = setup(["anna", "cleo"], ["ben"]);
    const cells = (guid: string) => ({
      guid,
      sheetId: "1",
      type: 1,
      subType: null,
      rangeOrObjectId: { c1: 0, r1: 0, c2: 3, r2: 3 },
    });
    const a = await join(ANNA);
    hub.message(a.id, auth("anna", { editorType: 1 }));
    hub.message(a.id, { type: "getLock", block: [cells("ga")] });
    const b = await join(BEN);
    const c = await join({ id: "cleo", name: "Cleo" });
    hub.message(c.id, auth("cleo", { editorType: 1 }));
    hub.message(b.id, auth("ben", { editorType: 0, mode: "edit" })); // 0: text, which grants every lock
    // The rule decides once a block asked for is held already (DocsCoServer getLock).
    hub.message(c.id, { type: "getLock", block: [cells("gc"), cells("ga")] });
    expect(Object.keys(hub.session(FILE)?.locks ?? {})).toEqual(["ga"]);
  });

  it("keeps the editor type of a session when a viewer comes back naming another", async () => {
    const { hub, join } = setup(["anna"], ["ben"]);
    const a = await join(ANNA);
    hub.message(a.id, auth("anna", { editorType: 1 }));
    const b = await join(BEN);
    hub.message(b.id, auth("ben", { editorType: 1 }));
    hub.close(b.id);
    const back = await join(BEN);
    hub.message(back.id, auth("ben", { editorType: 0, sessionId: b.id, user: { indexUser: 2 } }));
    expect(back.messages.map((m) => m.type)).toContain("auth");
    expect(hub.session(FILE)?.editorType).toBe(1);
  });

  it("answers a viewer who comes first in the form of the editor it opened", async () => {
    const { hub, join } = setup(["anna"], ["ben"]);
    const b = await join(BEN);
    hub.message(b.id, auth("ben", { editorType: 1 }));
    expect(b.messages.find((m) => m.type === "auth")?.locks).toEqual([]);
  });

  it("keeps the locks of a spreadsheet strict after an editor comes back into a new session", async () => {
    const { hub, join } = setup();
    const a = await join(ANNA);
    hub.message(a.id, auth("anna", { editorType: 1 }));
    hub.close(a.id); // nothing unsaved: the session ends, its ids live on for a restore
    const back = await join(ANNA);
    hub.message(back.id, auth("anna", { editorType: 1, sessionId: a.id, user: { indexUser: 1 } }));
    const answer = back.messages.find((m) => m.type === "auth");
    expect(answer?.locks).toEqual([]);
    expect(hub.session(FILE)?.editorType).toBe(1);
  });
});
