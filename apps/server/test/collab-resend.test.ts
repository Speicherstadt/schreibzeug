/** Was eine Engine nach einem Abriss noch einmal sendet (resend.ts), unter der Speichersperre, am Hub. */
import { describe, expect, it } from "vitest";
import type { HubUser } from "../src/collab/hub";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, change, type Journaled, last, NOW, startJournaled } from "./journal-harness";

type Joined = Awaited<ReturnType<Journaled["join"]>>;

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

/** Wie die Engine fragt: mit der Länge des Protokolls, die sie zuletzt hörte (docscoapi.js askSaveChanges). */
const ask = (server: Journaled, id: string, syncChangesIndex: number) =>
  server.hub.message(id, { type: "isSaveLock", syncChangesIndex });

const save = (server: Journaled, id: string, heard: number, data: Record<string, unknown>) => {
  ask(server, id, heard);
  server.hub.message(id, { type: "saveChanges", ...data });
};

/** Die Verbindung reißt ab, und die Engine kommt zurück. */
const breakAndReturn = async (server: Journaled, file: string, user: HubUser, id: string) => {
  server.hub.close(id);
  return server.comeBack(file, user, id);
};

const mayStart = ({ messages }: Joined) => last(messages, "saveLock")?.saveLock === false;
const FIRST = { startSaveChanges: true, endSaveChanges: false };
const LAST = { startSaveChanges: false, endSaveChanges: true };
const AGAIN = { reSave: 2 };

describe("changes sent again whose answer was lost", () => {
  it("are acknowledged when someone else has saved since, and the engine goes on counting behind their change", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      save(server, anna.id, 0, change(["anna"]));
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      ask(server, ben.id, 1);
      ask(server, back.id, 0);
      expect(mayStart(back)).toBe(false);
      server.hub.message(ben.id, change(["ben"]));
      // Bens Änderung kam an: Beim nächsten Fragen nennt Anna die neue Länge.
      save(server, back.id, 2, { ...change(["anna"]), ...AGAIN });
      expect(last(back.messages, "error")).toBeUndefined();
      expect(last(back.messages, "unSaveLock")).toMatchObject({ index: -1, syncChangesIndex: 2 });
      expect(texts(server, file)).toEqual(["anna", "ben"]);
      ask(server, ben.id, 2);
      expect(mayStart(ben)).toBe(true);
    }));

  it("are acknowledged after a restart of the server", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["anna"]));
      server.restart();
      const back = await server.comeBack(file, ANNA, anna.id);
      save(server, back.id, 0, { ...change(["anna"]), ...AGAIN });
      expect(last(back.messages, "unSaveLock")).toBeDefined();
      expect(texts(server, file)).toEqual(["anna"]);
    }));

  it("are acknowledged again when that answer is lost too, behind someone else's change", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      save(server, anna.id, 0, change(["anna"]));
      const second = await breakAndReturn(server, file, ANNA, anna.id);
      ask(server, ben.id, 1);
      ask(server, second.id, 0);
      server.hub.message(ben.id, change(["ben"]));
      save(server, second.id, 2, { ...change(["anna"]), ...AGAIN });
      const third = await breakAndReturn(server, file, ANNA, second.id);
      save(server, third.id, 2, { ...change(["anna"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["anna", "ben"]);
      // Die Antwort kam an, und das nächste geht unterwegs verloren: Es zählt, auch wenn es gleich ist.
      ask(server, third.id, 2);
      const fourth = await breakAndReturn(server, file, ANNA, third.id);
      save(server, fourth.id, 2, { ...change(["anna"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["anna", "ben", "anna"]);
    }));

  it("are acknowledged again when that answer is lost too, alone", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["anna"]));
      const second = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, second.id, 0, { ...change(["anna"]), ...AGAIN });
      const third = await breakAndReturn(server, file, ANNA, second.id);
      save(server, third.id, 0, { ...change(["anna"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["anna"]);
    }));
});

describe("a save in several parts", () => {
  /** Die Engine sendet nur den Teil ohne Antwort noch einmal, danach die übrigen (docscoapi.js _reSaveChanges). */
  const firstPartLost = async (server: Journaled, file: string) => {
    const anna = await server.join(file, ANNA);
    const ben = await server.join(file, BEN);
    save(server, anna.id, 0, { changes: '["p1"]', ...FIRST });
    return { ben, back: await breakAndReturn(server, file, ANNA, anna.id) };
  };

  it("goes on after the part that is sent again, and keeps the lock until its end", () =>
    inSession(async (server, file) => {
      const { ben, back } = await firstPartLost(server, file);
      save(server, back.id, 0, { changes: '["p1"]', ...FIRST, ...AGAIN });
      expect(last(back.messages, "savePartChanges")).toBeDefined();
      ask(server, ben.id, 1);
      expect(mayStart(ben)).toBe(false);
      server.hub.message(back.id, { type: "saveChanges", changes: '["p2"]', ...LAST });
      expect(texts(server, file)).toEqual(["p1", "p2"]);
      ask(server, ben.id, 2);
      expect(mayStart(ben)).toBe(true);
    }));

  it("takes the next part when it is lost on the way, even if it reads like the first", () =>
    inSession(async (server, file) => {
      const { back } = await firstPartLost(server, file);
      save(server, back.id, 0, { changes: '["p1"]', ...FIRST, ...AGAIN });
      const again = await breakAndReturn(server, file, ANNA, back.id);
      save(server, again.id, 1, { changes: '["p1"]', ...LAST, ...AGAIN });
      expect(texts(server, file)).toEqual(["p1", "p1"]);
    }));

  it("holds nothing twice when the answer to its last part is lost", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      await server.join(file, BEN);
      save(server, anna.id, 0, { changes: '["p1"]', ...FIRST });
      server.hub.message(anna.id, { type: "saveChanges", changes: '["p2"]', ...LAST });
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, back.id, 1, { changes: '["p2"]', ...LAST, ...AGAIN });
      expect(texts(server, file)).toEqual(["p1", "p2"]);
    }));

  it("is refused when someone else saved between its parts", () =>
    inSession(async (server, file) => {
      // Die anderen wenden Teile erst mit dem letzten an (docscoapi.js _onSaveChanges), also nach Bens Änderung.
      const { ben, back } = await firstPartLost(server, file);
      ask(server, ben.id, 1);
      ask(server, back.id, 0);
      server.hub.message(ben.id, change(["ben"]));
      save(server, back.id, 2, { changes: '["p1"]', ...FIRST, ...AGAIN });
      expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
      expect(texts(server, file)).toEqual(["p1", "ben"]);
    }));
});

describe("changes sent again that never arrived", () => {
  it("count even if they read like the ones before, as when Delete removes two equal letters", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      await server.join(file, BEN);
      save(server, anna.id, 0, change(["delete l"]));
      ask(server, anna.id, 1);
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, back.id, 1, { ...change(["delete l"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["delete l", "delete l"]);
    }));
});

describe("an undo sent again", () => {
  it("still cuts the log when it never arrived", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["a", "b", "b"]));
      ask(server, anna.id, 3);
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, back.id, 3, { ...change(["b"]), deleteIndex: 1, ...AGAIN });
      expect(texts(server, file)).toEqual(["a", "b"]);
    }));

  it.each([
    { name: "with changes", changes: ["c"], left: ["a", "c"] },
    { name: "without", changes: [], left: ["a"] },
  ])("counts once when it arrived, $name, also behind someone else's change", ({ changes, left }) =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["a", "b"]));
      const undo = { ...change(changes), deleteIndex: 1 };
      save(server, anna.id, 2, undo);
      const cuts = server.hub.session(file)?.cuts;
      const ben = await server.join(file, BEN);
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, ben.id, left.length, change(["ben"]));
      save(server, back.id, left.length + 1, { ...undo, ...AGAIN });
      expect(last(back.messages, "error")).toBeUndefined();
      expect(texts(server, file)).toEqual([...left, "ben"]);
      expect(server.hub.session(file)?.cuts).toBe(cuts);
    }),
  );
});

describe("what an engine heard of the log", () => {
  /** Anna nimmt „b“ zurück, bevor es weg ist, und Ben kommt dazu: `unLockDocument` kürzt (apiBase.js _unlockDocument). */
  const cutByUnlock = async (server: Journaled, file: string, texts: [string, string]) => {
    const anna = await server.join(file, ANNA);
    save(server, anna.id, 0, change([texts[0]]));
    save(server, anna.id, 1, { ...change([texts[1]]), deleteIndex: 1 });
    // Ben wartet, bis Anna umgestellt hat (joining.ts); `join` ließe sie das sofort tun, ohne Kürzung.
    const ben = await server.open(file, BEN);
    server.hub.message(ben.id, { type: "auth", user: { id: BEN.id } });
    server.hub.message(anna.id, { type: "unLockDocument", isSave: false, unlock: true, deleteIndex: 1 });
    // Was die Engine danach als Länge nennt (docscoapi.js: jede Antwort mit syncChangesIndex außer -1).
    const lengths = anna.messages
      .map((m) => m.syncChangesIndex)
      .filter((n) => typeof n === "number" && n >= 0);
    return { anna, heard: lengths.at(-1) as number };
  };

  it("does not double a change after an undo that a newcomer's arrival cut", () =>
    inSession(async (server, file) => {
      const { anna, heard } = await cutByUnlock(server, file, ["a", "b"]);
      save(server, anna.id, heard, change(["c"]));
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, back.id, heard, { ...change(["c"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["a", "c"]);
    }));

  it("does not swallow an equal change that never arrived after such an undo", () =>
    inSession(async (server, file) => {
      const { anna, heard } = await cutByUnlock(server, file, ["delete l", "delete l"]);
      ask(server, anna.id, heard);
      const back = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, back.id, heard, { ...change(["delete l"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["delete l", "delete l"]);
    }));

  it("does not swallow an equal change after an idle break behind an acknowledged one", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      await server.join(file, BEN);
      save(server, anna.id, 0, change(["delete l"]));
      const second = await breakAndReturn(server, file, ANNA, anna.id);
      save(server, second.id, 0, { ...change(["delete l"]), ...AGAIN });
      expect(last(second.messages, "unSaveLock")).toMatchObject({ syncChangesIndex: 1 });
      // Die Bestätigung kam an; die Verbindung reißt im Leerlauf.
      const third = await breakAndReturn(server, file, ANNA, second.id);
      ask(server, third.id, 1);
      const fourth = await breakAndReturn(server, file, ANNA, third.id);
      save(server, fourth.id, 1, { ...change(["delete l"]), ...AGAIN });
      expect(texts(server, file)).toEqual(["delete l", "delete l"]);
    }));
});

describe("an engine that was alone and comes back to someone else", () => {
  it("does not cut their change with its next save after the acknowledgement", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["anna"]));
      server.hub.close(anna.id);
      const ben = await server.join(file, BEN);
      ask(server, ben.id, 1);
      const back = await server.comeBack(file, ANNA, anna.id);
      ask(server, back.id, 0);
      server.hub.message(ben.id, change(["ben"]));
      save(server, back.id, 2, { ...change(["anna"]), ...AGAIN });
      // Ihr `changesIndex`: aus Bens Änderung, danach aus der Antwort, außer -1 (docscoapi.js _onUnSaveLock).
      const { index } = last(back.messages, "unSaveLock") as { index: number };
      const from = index === -1 ? (last(back.messages, "saveChanges")?.changesIndex as number) : index;
      // Sie war allein und zählt noch ihre eine Änderung davor (word Send_Changes: SavedIndex).
      save(server, back.id, 2, { ...change(["anna 2"]), deleteIndex: 1 + from });
      expect(texts(server, file)).toEqual(["anna", "ben", "anna 2"]);
    }));

  it("holds nothing twice if its deleteIndex lay behind the end of the log", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["a"]));
      server.hub.close(anna.id);
      const ben = await server.join(file, BEN);
      const back = await server.comeBack(file, ANNA, anna.id);
      save(server, ben.id, 1, change(["ben"]));
      const from = last(back.messages, "saveChanges")?.changesIndex as number;
      const next = { ...change(["a 2"]), deleteIndex: 1 + from };
      save(server, back.id, 2, next);
      expect(texts(server, file)).toEqual(["a", "ben", "a 2"]);
      const again = await breakAndReturn(server, file, ANNA, back.id);
      save(server, again.id, 2, { ...next, ...AGAIN });
      expect(texts(server, file)).toEqual(["a", "ben", "a 2"]);
    }));
});

/*
 * Wer zurückkommt, während andere bearbeiten, muss umstellen (joining.ts). Eine Engine, der die Antwort auf
 * ihr Speichern fehlt, tut das erst nach dieser Antwort (sdkjs common/apiBase.js _unlockDocument, `canSave`):
 * Was sie noch einmal sendet, kommt also vorher an.
 */
describe("changes sent again before the engine has switched to editing together", () => {
  /** Zurück nach dem Abriss, ohne schon umzustellen (`comeBack` stellt sofort um). */
  const returnUnswitched = async (server: Journaled, file: string, user: HubUser, sessionId: string) => {
    server.hub.close(sessionId);
    const back = await server.open(file, user);
    const auth = { type: "auth", user: { id: user.id }, sessionId, lastOtherSaveTime: NOW };
    server.hub.message(back.id, auth);
    return back;
  };
  const switchNow = (server: Journaled, id: string, deleteIndex: number | null) =>
    server.hub.message(id, { type: "unLockDocument", isSave: false, unlock: true, deleteIndex });

  it("are acknowledged when someone else has saved since, and that follows when it switches", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      save(server, anna.id, 0, change(["anna"]));
      const back = await returnUnswitched(server, file, ANNA, anna.id);
      save(server, ben.id, 1, change(["ben"]));
      save(server, back.id, 0, { ...change(["anna"]), ...AGAIN });
      expect(last(back.messages, "drop")).toBeUndefined();
      // Bens Änderung hat sie noch nicht: Zählte sie sie mit, gälte ihre Kopie als eine, die sie hält.
      expect(last(back.messages, "unSaveLock")).toMatchObject({ index: -1, syncChangesIndex: 1 });
      switchNow(server, back.id, null);
      expect(last(back.messages, "saveChanges")).toMatchObject({
        changes: [{ change: '"ben"' }],
        syncChangesIndex: 2,
      });
      expect(texts(server, file)).toEqual(["anna", "ben"]);
    }));

  it("are acknowledged when the engine was alone and someone has joined since", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["a1"]));
      // Allein nennt jedes weitere Speichern, wo es anfängt (word/Editor/CollaborativeEditing.js Send_Changes).
      const second = { ...change(["a2"]), deleteIndex: 1 };
      save(server, anna.id, 1, second);
      server.hub.close(anna.id);
      const ben = await server.join(file, BEN);
      const back = await returnUnswitched(server, file, ANNA, anna.id);
      save(server, ben.id, 2, change(["ben"]));
      save(server, back.id, 1, { ...second, ...AGAIN });
      expect(last(back.messages, "drop")).toBeUndefined();
      expect(last(back.messages, "unSaveLock")).toBeDefined();
      switchNow(server, back.id, 2);
      expect(last(back.messages, "saveChanges")).toMatchObject({ changes: [{ change: '"ben"' }] });
      expect(texts(server, file)).toEqual(["a1", "a2", "ben"]);
    }));

  it("tell an engine that was alone where they begin, so that it takes nothing back when it switches", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      save(server, anna.id, 0, change(["a1"]));
      // Nach dem ersten Speichern ist ihr Verlauf leer: Auch das zweite nennt kein `deleteIndex` (word Send_Changes).
      save(server, anna.id, 1, change(["a2"]));
      server.hub.close(anna.id);
      const ben = await server.join(file, BEN);
      const back = await returnUnswitched(server, file, ANNA, anna.id);
      save(server, ben.id, 2, change(["ben"]));
      save(server, back.id, 1, { ...change(["a2"]), ...AGAIN });
      // Ihr `changesIndex`: 0 vom ersten Speichern, danach aus der Antwort, außer -1 (docscoapi.js _onUnSaveLock).
      const { index } = last(back.messages, "unSaveLock") as { index: number };
      // Sie zählt ihre eine Änderung im Verlauf dazu (word/Editor/History.js GetDeleteIndex).
      switchNow(server, back.id, 1 + (index === -1 ? 0 : index));
      expect(last(back.messages, "drop")).toBeUndefined();
      expect(last(back.messages, "saveChanges")).toMatchObject({ changes: [{ change: '"ben"' }] });
      expect(texts(server, file)).toEqual(["a1", "a2", "ben"]);
    }));

  it("are refused when they never arrived and someone else has saved since", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      const back = await returnUnswitched(server, file, ANNA, anna.id);
      save(server, ben.id, 0, change(["ben"]));
      save(server, back.id, 0, { ...change(["anna"]), ...AGAIN });
      expect(last(back.messages, "drop")).toBeDefined();
      expect(texts(server, file)).toEqual(["ben"]);
    }));
});
