/** Was eine Engine nach einem Abriss noch einmal sendet (resend.ts), unter der Speichersperre, am Hub. */
import { describe, expect, it } from "vitest";
import type { HubUser } from "../src/collab/hub";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";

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
  it("are acknowledged when someone else has saved since: the engine knows its own place in the log", () =>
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
      expect(last(back.messages, "unSaveLock")).toMatchObject({ index: 0, syncChangesIndex: 2 });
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
