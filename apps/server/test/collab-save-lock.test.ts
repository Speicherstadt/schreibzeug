import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { type Journal, NO_JOURNAL } from "../src/collab/journal";
import { LOG_LIMITS } from "../src/collab/limits";
import { SAVE_LOCK_MS } from "../src/collab/save-lock";
import { createSession, disconnect, RESTORE_CODE, receive, type Session } from "../src/collab/session";
import { ANNA, BEN, last, startJournaled } from "./journal-harness";
import { letIn, switchAll } from "./switching";

const NOW = 1_800_000_000_000;
type Data = { type: string } & Record<string, unknown>;
type Step = ReturnType<typeof receive>;

/** Nach einer Anmeldung stellen die Engines gleich um; ums Warten geht es in collab-join.test.ts. */
const send = (session: Session, who: string, data: Data, now = NOW) => {
  const step = receive(session, who, data, now);
  return data.type === "auth" ? switchAll(step, now) : step;
};
const auth = (id: string, extra: Record<string, unknown> = {}): Data => ({
  type: "auth",
  user: { id, username: id },
  openCmd: { url: `blob:${id}` },
  ...extra,
});
const ASK: Data = { type: "isSaveLock" };
const save = (changes: string[], extra: Record<string, unknown> = {}): Data => ({
  type: "saveChanges",
  changes: JSON.stringify(changes),
  startSaveChanges: true,
  endSaveChanges: true,
  ...extra,
});
const answer = (step: Step, type: string) =>
  step.out.find(({ to, message }) => to === "self" && message.type === type)?.message;
/** Was die Engine auf ihre Frage hört: true, sie muss warten. */
const mustWait = (step: Step) => answer(step, "saveLock")?.saveLock;
const texts = (session: Session) => session.changes.map(({ change }) => JSON.parse(change));

/** Anna und Ben in einer Sitzung; Anna hat die Sperre. */
const annaSaves = () => {
  const both = send(send(createSession("file", 1, "key"), "a", auth("anna")).session, "b", auth("ben"));
  return send(both.session, "a", ASK);
};

describe("save lock", () => {
  it("lets only one person save at a time, as DocsCoServer isSaveLock does (#380)", () => {
    const first = annaSaves();
    expect(mustWait(first)).toBe(false);
    const second = send(first.session, "b", ASK);
    expect(mustWait(second)).toBe(true);
    const saved = send(second.session, "a", save(["x"]));
    expect(mustWait(send(saved.session, "b", ASK))).toBe(false);
  });

  it("gives it again to the one who holds it", () => {
    expect(mustWait(send(annaSaves().session, "a", ASK))).toBe(false);
  });

  it("keeps it until the last part of a save", () => {
    const part = send(annaSaves().session, "a", save(["x"], { endSaveChanges: false }));
    expect(answer(part, "savePartChanges")).toBeDefined();
    expect(mustWait(send(part.session, "b", ASK))).toBe(true);
    const last = send(part.session, "a", save(["y"], { startSaveChanges: false }));
    expect(mustWait(send(last.session, "b", ASK))).toBe(false);
  });

  it.each([
    ["the engine gives it back", { type: "unSaveLock" }],
    ["the save had nothing to send", { type: "unLockDocument", isSave: true }],
    ["the engine is done for good", { type: "close" }],
  ])("is free when %s", (_name, data) => {
    const { session } = send(annaSaves().session, "a", data);
    expect(mustWait(send(session, "b", ASK))).toBe(false);
  });

  it("stays when the engine only gives back its blocks, or someone else gives up a save", () => {
    const blocks = send(annaSaves().session, "a", { type: "unLockDocument", isSave: false });
    const other = send(blocks.session, "b", { type: "unSaveLock" });
    // Ben hört trotzdem eine Antwort: Seine Engine fragte sonst alle zehn Sekunden wieder.
    expect(answer(other, "unSaveLock")).toBeDefined();
    expect(mustWait(send(other.session, "b", ASK))).toBe(true);
  });

  it("is free when its holder leaves", () => {
    const { session } = disconnect(annaSaves().session, "a", NOW);
    expect(mustWait(send(session, "b", ASK))).toBe(false);
  });

  it("is free when its holder comes back before the old connection is known to be gone", () => {
    const back = send(annaSaves().session, "a2", auth("anna", { sessionId: "a" }));
    expect(answer(back, "auth")).toBeDefined();
    expect(mustWait(send(back.session, "b", ASK))).toBe(false);
  });

  it("is free after its time, and each part of a save starts the time anew", () => {
    const { session } = annaSaves();
    expect(mustWait(send(session, "b", ASK, NOW + SAVE_LOCK_MS - 1))).toBe(true);
    expect(mustWait(send(session, "b", ASK, NOW + SAVE_LOCK_MS))).toBe(false);
    const part = send(session, "a", save(["x"], { endSaveChanges: false }), NOW + SAVE_LOCK_MS - 1);
    expect(mustWait(send(part.session, "b", ASK, NOW + SAVE_LOCK_MS))).toBe(true);
  });

  it("is free when the log is full and the save is refused", () => {
    const { session } = annaSaves();
    const change = { docid: "file", change: "1", time: NOW, user: "anna1", useridoriginal: "anna" };
    const full = { ...session, changes: Array.from({ length: LOG_LIMITS.changes }, () => change) };
    const refused = send(full, "a", save(["x"]));
    expect(answer(refused, "drop")).toBeDefined();
    expect(mustWait(send(refused.session, "b", ASK))).toBe(false);
  });

  it("is free when a part that is not the last overfills the log", () => {
    const { session } = annaSaves();
    const change = { docid: "file", change: "1", time: NOW, user: "anna1", useridoriginal: "anna" };
    const full = { ...session, changes: Array.from({ length: LOG_LIMITS.changes }, () => change) };
    const refused = send(full, "a", save(["x"], { endSaveChanges: false }));
    expect(answer(refused, "drop")).toBeDefined();
    expect(mustWait(send(refused.session, "b", ASK))).toBe(false);
  });

  it("is free when the change could not be recorded", async () => {
    const heard: Record<string, unknown>[] = [];
    const journal: Journal = { ...NO_JOURNAL, record: (before, after) => before.changes === after.changes };
    const hub = createHub({ access: async () => ({ version: 1, role: "edit" }), journal });
    const anna = (await hub.open("file", { id: "anna", name: "Anna" }, () => {})) as string;
    const ben = (await hub.open("file", { id: "ben", name: "Ben" }, (m) => heard.push(m))) as string;
    hub.message(anna, auth("anna"));
    hub.message(ben, auth("ben"));
    letIn(hub, "file");
    hub.message(anna, ASK);
    hub.message(anna, save(["x"]));
    hub.message(ben, ASK);
    expect(heard.findLast(({ type }) => type === "saveLock")).toEqual({ type: "saveLock", saveLock: false });
  });

  it("is free after a restart of the server", async () => {
    const server = await startJournaled();
    const file = server.addFile();
    const anna = await server.join(file, ANNA);
    const ben = await server.join(file, BEN);
    server.hub.message(anna.id, ASK);
    server.restart();
    const back = await server.comeBack(file, BEN, ben.id);
    server.hub.message(back.id, ASK);
    expect(last(back.messages, "saveLock")?.saveLock).toBe(false);
    await server.stop();
  });

  it("does not answer someone who takes no part", () => {
    expect(send(annaSaves().session, "nobody", ASK).out).toEqual([]);
  });
});

describe("a save that comes too late", () => {
  /** Annas Zeit ist um, Ben hat gespeichert. */
  const overtaken = () => {
    const ben = send(annaSaves().session, "b", ASK, NOW + SAVE_LOCK_MS);
    return send(ben.session, "b", save(["ben"]), NOW + SAVE_LOCK_MS);
  };

  it("is refused once someone else has saved: it does not know their change", () => {
    const late = send(overtaken().session, "a", save(["anna"]), NOW + SAVE_LOCK_MS);
    expect(answer(late, "error")).toMatchObject({ code: RESTORE_CODE });
    expect(texts(late.session)).toEqual(["ben"]);
    expect(late.out).toHaveLength(1);
  });

  it("is refused while someone else saves, and leaves them the lock", () => {
    const ben = send(annaSaves().session, "b", ASK, NOW + SAVE_LOCK_MS);
    const late = send(ben.session, "a", save(["anna"]), NOW + SAVE_LOCK_MS);
    expect(answer(late, "error")).toBeDefined();
    expect(mustWait(send(late.session, "a", ASK, NOW + SAVE_LOCK_MS))).toBe(true);
    const saved = send(late.session, "b", save(["ben"]), NOW + SAVE_LOCK_MS);
    expect(texts(saved.session)).toEqual(["ben"]);
  });

  it("counts while nobody has taken over", () => {
    const late = send(annaSaves().session, "a", save(["anna"]), NOW + 2 * SAVE_LOCK_MS);
    expect(texts(late.session)).toEqual(["anna"]);
  });

  it("counts after asking again: the engine takes in the others' changes first", () => {
    const again = send(overtaken().session, "a", ASK, NOW + SAVE_LOCK_MS);
    const saved = send(again.session, "a", save(["anna"]), NOW + SAVE_LOCK_MS);
    expect(texts(saved.session)).toEqual(["ben", "anna"]);
  });

  it("is refused when sent again after a reconnect behind someone else's change", () => {
    // Die Engine fragt nach dem Wiederverbinden, sendet dann aber das Alte (docscoapi.js _reSaveChanges).
    const back = send(annaSaves().session, "a2", auth("anna", { sessionId: "a" }));
    const again = save(["anna"], { reSave: 2 });
    const alone = send(send(back.session, "a2", ASK).session, "a2", again);
    expect(texts(alone.session)).toEqual(["anna"]);

    const ben = send(send(back.session, "b", ASK).session, "b", save(["ben"]));
    const late = send(send(ben.session, "a2", ASK).session, "a2", again);
    expect(answer(late, "error")).toBeDefined();
    expect(texts(late.session)).toEqual(["ben"]);
    expect(mustWait(send(late.session, "b", ASK))).toBe(false);
  });

  it("answers a save without changes that never asked, while someone else saves", () => {
    // Eine Tabelle übernimmt fremde Änderungen und meldet sich dann ohne zu fragen (cell/api.js _autoSaveInner).
    const empty = send(annaSaves().session, "b", save([]));
    expect(answer(empty, "unSaveLock")).toBeDefined();
    expect(mustWait(send(empty.session, "b", ASK))).toBe(true);
  });

  it.each<[string, [string, Data, number?][]]>([
    [
      "someone else gives up a save",
      [
        ["b", ASK],
        ["b", { type: "unSaveLock" }],
      ],
    ],
    ["another person comes back", [["c2", auth("carla", { sessionId: "c", lastOtherSaveTime: NOW })]]],
    [
      "someone else is overtaken",
      [
        ["b", ASK],
        ["c", ASK, NOW + SAVE_LOCK_MS],
        ["c", { type: "unSaveLock" }],
      ],
    ],
  ])("is still refused after %s", (_name, steps) => {
    const run = (start: Session, all: [string, Data, number?][]) =>
      all.reduce((session, [who, data, now]) => send(session, who, data, now).session, start);
    const behind = run(annaSaves().session, [
      ["c", auth("carla")],
      ["a2", auth("anna", { sessionId: "a" })],
      ["b", ASK],
      ["b", save(["ben"])],
      ...steps,
      ["a2", ASK, NOW + SAVE_LOCK_MS],
    ]);
    const late = send(behind, "a2", save(["anna"], { reSave: 2 }), NOW + SAVE_LOCK_MS);
    expect(answer(late, "error")).toMatchObject({ code: RESTORE_CODE });
  });
});
