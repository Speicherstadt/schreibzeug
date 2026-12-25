/** Was auf ein zu spätes Speichern folgt (save-lock.ts `savesTooLate`), am Hub mit mitgeschriebenem Protokoll. */
import { describe, expect, it } from "vitest";
import { SAVE_LOCK_MS } from "../src/collab/save-lock";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";

const ASK = { type: "isSaveLock" };

const inSession = async (run: (server: Journaled, file: string) => Promise<void>) => {
  const server = await startJournaled();
  try {
    await run(server, server.addFile());
  } finally {
    await server.stop();
  }
};

const texts = (server: Journaled, file: string) =>
  server.hub.session(file)?.changes.map(({ change: text }) => JSON.parse(text));

/** Annas Verbindung reißt beim Speichern ab. Sie kommt zurück, aber Ben ist zuerst an der Reihe. */
const benSavesFirst = async (server: Journaled, file: string, anna: string, ben: string) => {
  server.hub.close(anna);
  const back = await server.comeBack(file, ANNA, anna);
  server.hub.message(ben, ASK);
  server.hub.message(ben, change(["ben"]));
  server.hub.message(back.id, ASK);
  expect(last(back.messages, "saveLock")?.saveLock).toBe(false);
  return back;
};

describe("a late undo", () => {
  // Wer allein war und zurücknimmt, sendet keine Änderungen, nur `deleteIndex` (sdkjs
  // word/Editor/CollaborativeEditing.js Send_Changes: `0 < aChanges.length || null !== deleteIndex`).
  const undo = { ...change([]), deleteIndex: 1 };

  it("does not cut what someone else saved after a reconnect", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      server.hub.message(anna.id, change(["a1", "a2"]));
      server.hub.message(anna.id, ASK);
      const ben = await server.join(file, BEN);
      const back = await benSavesFirst(server, file, anna.id, ben.id);
      server.hub.message(back.id, { ...undo, reSave: 2 });
      expect(texts(server, file)).toEqual(["a1", "a2", "ben"]);
      expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    }));

  it("does not cut what someone else saved after the time was up", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      server.hub.message(anna.id, change(["a1", "a2"]));
      server.hub.message(anna.id, ASK);
      const ben = await server.join(file, BEN);
      server.advance(SAVE_LOCK_MS);
      server.hub.message(ben.id, ASK);
      server.hub.message(ben.id, change(["ben"]));
      server.hub.message(anna.id, undo);
      expect(texts(server, file)).toEqual(["a1", "a2", "ben"]);
    }));
});

describe("the copy of an engine whose save was refused", () => {
  /**
   * Bens Änderung kam bei Anna noch an, und ihr Editor zählt sie mit (editor-core
   * session-progress.ts `seen`). Übernommen hat ihre Engine sie nicht (sdkjs common/docscoapi.js
   * `_reSaveChanges`), und danach tut sie es nie mehr. Ihr Editor speichert dann einmal den Rest.
   */
  const refused = async (server: Journaled, file: string) => {
    const anna = await server.join(file, ANNA);
    const ben = await server.join(file, BEN);
    server.hub.message(anna.id, ASK);
    const back = await benSavesFirst(server, file, anna.id, ben.id);
    expect(last(back.messages, "saveChanges")?.syncChangesIndex).toBe(1);
    server.hub.message(back.id, { ...change(["anna"]), reSave: 2 });
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    return { back, ben, save: { baseVersion: 5, index: 1, key: back.key, cuts: 0, member: back.id } };
  };

  it("is not stored over the others' changes while they take part", () =>
    inSession(async (server, file) => {
      const { back, save } = await refused(server, file);
      server.hub.message(back.id, { type: "close" });
      expect(server.hub.begin(file, save)).toBe(false);
    }));

  it("does not count as holding their change when it is stored", () =>
    inSession(async (server, file) => {
      const { back, ben, save } = await refused(server, file);
      server.hub.message(back.id, { type: "close" });
      server.hub.close(ben.id);
      expect(server.hub.begin(file, save)).toBe(true);
      server.hub.stored(file, 6, save);
      server.hub.close(back.id);
      // Bens Änderung steht in keiner Version: Die Sitzung wartet auf jemanden, der sie speichert.
      expect(texts(server, file)).toEqual(["ben"]);
    }));

  it("takes no part again when its connection comes back", () =>
    inSession(async (server, file) => {
      const { back } = await refused(server, file);
      server.hub.message(back.id, { type: "close" });
      server.hub.close(back.id);
      // So meldet sich die Engine nach `_onDrop` (docscoapi.js getAuthCommand); 60 s nach dem Senden
      // wiederholt sie es ungefragt (`errorTimeOutSave`).
      const again = await server.comeBack(file, ANNA, back.id, { isCloseCoAuthoring: true });
      server.hub.message(again.id, { ...change(["anna"]), reSave: 1 });
      expect(last(again.messages, "auth")).toBeUndefined();
      expect(server.hub.session(file)?.participants.map(({ idOriginal }) => idOriginal)).toEqual(["ben"]);
      expect(texts(server, file)).toEqual(["ben"]);
    }));
});

it("ignores a save sent again after a minute without an answer: the first one arrived", () =>
  inSession(async (server, file) => {
    // Sehr langsame Leitung: Die Engine wartet 60 s und sendet dann dasselbe (docscoapi.js `_reSaveChanges(1)`).
    const anna = await server.join(file, ANNA);
    const ben = await server.join(file, BEN);
    server.hub.message(anna.id, ASK);
    server.hub.message(anna.id, change(["anna"]));
    server.hub.message(anna.id, { ...change(["anna"]), reSave: 1 });
    expect(texts(server, file)).toEqual(["anna"]);
    server.hub.message(ben.id, ASK);
    server.hub.message(anna.id, { ...change(["anna"]), reSave: 1 });
    expect(last(anna.messages, "error")).toBeUndefined();
    expect(texts(server, file)).toEqual(["anna"]);
  }));

describe("someone who signs in again on the same connection", () => {
  it("gives the lock back when they leave", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      server.hub.message(anna.id, ASK);
      server.hub.message(anna.id, { type: "auth" });
      server.hub.close(anna.id);
      server.hub.message(ben.id, ASK);
      expect(last(ben.messages, "saveLock")?.saveLock).toBe(false);
    }));

  it("leaves nothing behind in the session, however often", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      for (let n = 0; n < 20; n++) {
        server.hub.message(anna.id, { type: "auth" });
        server.hub.message(anna.id, { type: "auth", sessionId: anna.id });
      }
      expect(Object.keys(server.hub.session(file)?.saveLock.behind ?? {})).toHaveLength(1);
      server.hub.close(anna.id);
      expect(server.hub.session(file)?.saveLock.behind ?? {}).toEqual({});
    }));
});
