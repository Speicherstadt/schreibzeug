/** Was auf ein zu spätes Speichern folgt (save-lock.ts `savesTooLate`), am Hub mit mitgeschriebenem Protokoll. */
import { describe, expect, it } from "vitest";
import { SAVE_LOCK_MS } from "../src/collab/save-lock";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, CARLA, change, type Journaled, last, startJournaled } from "./journal-harness";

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

describe("an engine that stops working alone", () => {
  // Kommt jemand dazu, nennt sie immer das Ende ihrer eigenen Änderungen als `deleteIndex`, auch wenn sie
  // nichts zurücknimmt (sdkjs common/apiBase.js `_unlockDocument`, word/Editor/History.js `GetDeleteIndex`).
  const unlock = (deleteIndex: number) => ({ type: "unLockDocument", isSave: false, deleteIndex });

  it("does not cut what the newcomer saved before its message arrived", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      server.hub.message(anna.id, change(["a1", "a2"]));
      const ben = await server.join(file, BEN);
      server.hub.message(ben.id, ASK);
      server.hub.message(ben.id, change(["ben"]));
      server.hub.message(anna.id, unlock(2));
      expect(texts(server, file)).toEqual(["a1", "a2", "ben"]);
      // Sie hat nichts zurückgenommen und übernimmt Bens Änderung wie sonst.
      expect(last(anna.messages, "error")).toBeUndefined();
    }));

  it("has to open the document again if it took back what the newcomer built on", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      server.hub.message(anna.id, change(["a1", "a2"]));
      const ben = await server.join(file, BEN);
      server.hub.message(ben.id, ASK);
      server.hub.message(ben.id, change(["ben"]));
      server.hub.message(anna.id, unlock(1));
      expect(texts(server, file)).toEqual(["a1", "a2", "ben"]);
      expect(last(anna.messages, "error")?.code).toBe(RESTORE_CODE);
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

describe("a refused engine that has not heard of it", () => {
  it("is told again when it comes back, and its save stays refused", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      server.hub.message(anna.id, ASK);
      const back = await benSavesFirst(server, file, anna.id, ben.id);
      server.hub.message(back.id, { ...change(["anna"]), reSave: 2 });
      // Die Verbindung reißt ab, bevor die Ablehnung ankommt: Die Engine will weiter senden.
      server.hub.close(back.id);
      const again = await server.comeBack(file, ANNA, back.id);
      expect(last(again.messages, "error")?.code).toBe(RESTORE_CODE);
      server.hub.message(again.id, ASK);
      server.hub.message(again.id, { ...change(["anna"]), reSave: 2 });
      expect(texts(server, file)).toEqual(["ben"]);
    }));
});

it("lets an engine sent away for a full disk store its rest after a restart", () =>
  inSession(async (server, file) => {
    const anna = await server.join(file, ANNA);
    server.hub.message(anna.id, change(["a1"]));
    const save = { baseVersion: 5, index: 1, key: anna.key, cuts: 0, member: anna.id };
    server.hub.begin(file, save);
    server.hub.stored(file, 6, save);
    server.setAccess(() => ({ version: 6, role: "edit" }));
    const sql = server.db.$client;
    sql.exec(
      "create trigger voll before insert on collab_changes begin select raise(abort, 'disk full'); end",
    );
    server.hub.message(anna.id, change(["a2"]));
    expect(last(anna.messages, "drop")).toBeDefined();
    server.hub.message(anna.id, { type: "close" });
    sql.exec("drop trigger voll");
    server.restart();
    // Ihr Text steht nur noch in diesem Tab; ihr Editor speichert ihn von Hand.
    const back = await server.comeBack(file, ANNA, anna.id, {
      lastOtherSaveTime: -1,
      isCloseCoAuthoring: true,
    });
    expect(
      server.hub.begin(file, { ...save, member: last(back.messages, "auth")?.sessionId as string }),
    ).toBe(true);
  }));

describe("what the relay remembers of a refused copy", () => {
  /** Anna hat `a1` in Version 6 gespeichert; ihr nächstes Speichern wird abgelehnt, weil Ben schneller war. */
  const refusedAfterOne = async (server: Journaled, file: string) => {
    const anna = await server.join(file, ANNA);
    const ben = await server.join(file, BEN);
    server.hub.message(anna.id, ASK);
    server.hub.message(anna.id, change(["a1"]));
    const save = { baseVersion: 5, index: 1, key: anna.key, cuts: 0, member: anna.id };
    server.hub.begin(file, save);
    server.hub.stored(file, 6, save);
    const back = await benSavesFirst(server, file, anna.id, ben.id);
    server.hub.message(back.id, { ...change(["a2"]), reSave: 2 });
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    server.hub.message(back.id, { type: "close" });
    return { ben, rest: { ...save, index: 2, member: back.id } };
  };

  it("is what the copy holds, not less", () =>
    inSession(async (server, file) => {
      const { ben, rest } = await refusedAfterOne(server, file);
      server.hub.close(ben.id);
      expect(server.hub.begin(file, rest)).toBe(true);
      server.hub.stored(file, 7, rest);
      expect(server.hub.session(file)?.savedIndex).toBe(1);
    }));

  it("is not more than a save begun earlier says", () =>
    inSession(async (server, file) => {
      const { rest } = await refusedAfterOne(server, file);
      server.hub.stored(file, 7, { ...rest, index: 0 });
      expect(server.hub.session(file)?.savedIndex).toBe(0);
    }));

  it("stays while the others go on, and when someone else is refused too", () =>
    inSession(async (server, file) => {
      const { ben, rest } = await refusedAfterOne(server, file);
      server.hub.message(ben.id, ASK);
      server.hub.message(ben.id, { type: "unSaveLock" });
      const carla = await server.join(file, CARLA);
      server.hub.message(carla.id, ASK);
      server.hub.close(carla.id);
      const back = await server.comeBack(file, CARLA, carla.id);
      server.hub.message(ben.id, ASK);
      server.hub.message(ben.id, change(["ben2"]));
      server.hub.message(back.id, { ...change(["carla"]), reSave: 2 });
      expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
      expect(server.hub.begin(file, rest)).toBe(false);
    }));
});

it("does not replace a version someone else stored whole before they left", () =>
  inSession(async (server, file) => {
    const anna = await server.join(file, ANNA);
    const ben = await server.join(file, BEN);
    server.hub.message(anna.id, ASK);
    server.advance(SAVE_LOCK_MS);
    server.hub.message(ben.id, ASK);
    server.hub.message(ben.id, change(["ben"]));
    const save = { baseVersion: 5, index: 1, key: ben.key, cuts: 0, member: ben.id };
    server.hub.begin(file, save);
    server.hub.stored(file, 6, save);
    server.hub.close(ben.id);
    server.hub.message(anna.id, change(["anna"]));
    expect(last(anna.messages, "error")?.code).toBe(RESTORE_CODE);
    server.hub.message(anna.id, { type: "close" });
    expect(server.hub.begin(file, { ...save, member: anna.id })).toBe(false);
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
      await server.join(file, BEN);
      server.hub.close(anna.id);
      expect(server.hub.session(file)?.saveLock.behind).toEqual({});
    }));
});
