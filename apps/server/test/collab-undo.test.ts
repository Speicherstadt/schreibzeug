import { nodeSchema, type SessionSave, sessionSaveHeaders } from "@schreibzeug/files-api";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { startServer } from "./harness";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";
import { letIn } from "./switching";

/*
 * Ein Rückgängig streicht Änderungen aus dem Protokoll, die die Engine schon gesendet hat (sdkjs
 * word/Editor/CollaborativeEditing.js Send_Changes, cell/api.js _onSaveChanges: `deleteIndex`). Bis
 * eine Version den neuen Stand enthält, ist er nirgends gespeichert.
 */

let s: Journaled;
let file: string;
beforeEach(async () => {
  s = await startJournaled();
  file = s.addFile();
});
afterEach(() => s.stop());

/** Was die Engine nach einem Rückgängig sendet: ab `deleteIndex` streichen, dann `changes` anhängen. */
const undoTo = (deleteIndex: number, changes: string[] = []) => ({ ...change(changes), deleteIndex });

const SAVED = "schreibzeug:saved";
const saved = (anna: { messages: Array<Record<string, unknown>> }) => last(anna.messages, SAVED);

/** Speichert, was die Seite in diesem Moment über das Protokoll weiß: erst die Kopie, dann `store`. */
const copyOf = (anna: { key: string; messages: Array<Record<string, unknown>> }, index: number) => {
  const cuts = saved(anna)?.cuts as number;
  return { baseVersion: 5, index, key: anna.key, cuts } satisfies SessionSave;
};
const store = (version: number, save: SessionSave) => {
  expect(s.hub.begin(file, save)).toBe(true);
  s.setAccess(() => ({ version, role: "edit" }));
  s.hub.stored(file, version, save);
};

/** Anna hat `changes` getippt und gespeichert (Version 6). */
const typedAndSaved = async (changes: string[]) => {
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(changes));
  store(6, copyOf(anna, changes.length));
  expect(saved(anna)).toEqual({ type: SAVED, index: changes.length, length: changes.length, cuts: 0 });
  return anna;
};

describe("Rückgängig nach dem Speichern", () => {
  it("sagt allen, dass die neueste Version nicht mehr zum Protokoll passt, bis eine sie ersetzt", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    // Ben sieht nur zu: Solange Anna allein bearbeitet, kürzt ihre Engine das Protokoll.
    s.setAccess((_file, user) => ({ version: 6, role: user === BEN.id ? "view" : "edit" }));
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, undoTo(0));
    expect(last(anna.messages, "unSaveLock")).toMatchObject({ syncChangesIndex: 0 });
    for (const someone of [anna, ben])
      expect(saved(someone)).toEqual({ type: SAVED, index: -1, length: 0, cuts: 1 });

    store(7, copyOf(anna, 0));
    expect(saved(anna)).toEqual({ type: SAVED, index: 0, length: 0, cuts: 1 });
  });

  it("gilt auch als ungespeichert, wenn in derselben Nachricht gleich viele Änderungen dazukommen", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, undoTo(0, ["n1", "n2"]));
    expect(saved(anna)).toEqual({ type: SAVED, index: -1, length: 2, cuts: 1 });
    store(7, copyOf(anna, 2));
    expect(saved(anna)).toMatchObject({ index: 2 });
  });

  it("sagt es auch, wenn die Engine in Teilen sendet: gekürzt wird mit dem ersten", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, { ...undoTo(1, ["n1"]), endSaveChanges: false });
    expect(saved(anna)).toEqual({ type: SAVED, index: -1, length: 2, cuts: 1 });
    s.hub.message(anna.id, { ...undoTo(1, ["n2"]), startSaveChanges: false });
    expect(last(anna.messages, "unSaveLock")).toMatchObject({ syncChangesIndex: 3 });
  });

  it("zählt jedes Rückgängig: eine Kopie zwischen zweien gilt nicht für den Stand danach", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, undoTo(0, ["b1", "b2"]));
    const between = copyOf(anna, 2);
    s.hub.message(anna.id, undoTo(0, ["c1", "c2"]));
    store(7, between);
    expect(saved(anna)).toEqual({ type: SAVED, index: -1, length: 2, cuts: 2 });
  });

  it("lässt eine Version gelten, die nur enthält, was stehen bleibt", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, change(["a3"]));
    s.hub.message(anna.id, undoTo(2));
    expect(saved(anna)).toEqual({ type: SAVED, index: 2, length: 2, cuts: 1 });
  });

  it("sagt nichts, wenn `deleteIndex` nichts streicht: die Engine sendet ihn mit jeder Änderung", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    const heard = anna.messages.length;
    s.hub.message(anna.id, undoTo(2, ["a3"]));
    expect(anna.messages.slice(heard).map(({ type }) => type)).toEqual(["unSaveLock"]);
    expect(s.hub.session(file)?.savedIndex).toBe(2);
  });

  it("zählt eine Kopie nicht, die vor dem Rückgängig entstand und danach ankommt", async () => {
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1", "a2"]));
    const copy = copyOf(anna, 2);
    s.hub.message(anna.id, undoTo(0, ["n1", "n2"]));
    store(6, copy); // die neueste Version hält a1 und a2, das Protokoll n1 und n2
    expect(saved(anna)).toEqual({ type: SAVED, index: -1, length: 2, cuts: 1 });
  });

  it("nennt die Länge auch, wenn die Engine ohne Speichern kürzt: `unSaveLock` sagt sie dort nicht", async () => {
    // Kommt jemand dazu, streicht die Engine mit unLockDocument (common/apiBase.js _unlockDocument).
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, { type: "unLockDocument", isSave: false, deleteIndex: 1 });
    expect(saved(anna)).toEqual({ type: SAVED, index: -1, length: 1, cuts: 1 });
  });

  it("behält die Sitzung, wenn Anna vor dem Speichern geht, und nimmt ihr spätes Speichern an", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, undoTo(0));
    const late = copyOf(anna, 0);
    s.hub.close(anna.id);
    expect(s.hub.session(file)?.changes).toEqual([]);
    // Wer jetzt öffnet, beginnt an der Basisversion ohne a1 und a2, und erfährt, dass zu speichern ist.
    const ben = await s.join(file, BEN);
    expect(ben.messages[0]).toMatchObject({ baseVersion: 5 });
    expect(saved(ben)).toMatchObject({ index: -1, length: 0 });
    store(7, late);
    expect(saved(ben)).toMatchObject({ index: 0, length: 0 });
  });

  it("zählt eine solche Kopie auch nicht, wenn die Sitzung inzwischen endete und neu begann", async () => {
    // Nichts war gespeichert, also gilt ein leeres Protokoll als ganz gespeichert und die Sitzung endet;
    // die nächste beginnt an derselben Version und übernimmt ihren Schlüssel (restart.ts sessionAfter).
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1", "a2"]));
    const copy = copyOf(anna, 2);
    s.hub.message(anna.id, undoTo(0));
    s.hub.close(anna.id);
    expect(s.hub.session(file)).toBeUndefined();
    const back = await s.comeBack(file, ANNA, anna.id);
    store(6, copy);
    expect(saved(back)).toMatchObject({ index: -1 });
  });

  it("zählt das Speichern eines Editors, der die Kürzungen nicht kennt, nach der Länge", async () => {
    // Ein Tab von vor dem Update nennt keine; sonst gälte jedes seiner Speichern als überholt, und er
    // speicherte weiter, auch wenn das Protokoll längst wieder länger ist.
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, undoTo(0, ["n1", "n2", "n3"]));
    store(7, { baseVersion: 5, index: 3, key: anna.key });
    expect(saved(anna)).toMatchObject({ index: 3 });
  });

  it("gibt einer Seite, die noch lädt, nichts, was vor ihrem `auth` rückgängig gemacht wurde", async () => {
    // Die Verbindung steht, sobald die Seite aufgeht, das `auth` folgt nach dem Laden der Engine. Bis
    // dahin legt sie `saveChanges` beiseite und wendet nach dem `auth` an, was über das Protokoll
    // hinausgeht (common/docscoapi.js _updateAuthChanges), also genau das Gestrichene.
    const anna = await s.join(file, ANNA);
    const ben = await s.open(file, BEN);
    const heard = ben.messages.length;
    s.hub.message(anna.id, change(["a1", "a2"]));
    s.hub.message(anna.id, undoTo(0));
    expect(ben.messages.slice(heard).filter(({ type }) => type === "saveChanges")).toEqual([]);
    s.hub.message(ben.id, { type: "auth", user: { id: "ben" } });
    letIn(s.hub, file);
    expect(last(ben.messages, "authChanges")).toMatchObject({ changes: [] });
    expect(saved(ben)).toEqual({ type: SAVED, index: 0, length: 0, cuts: 1 });
  });

  it("sagt einer Kopie außerhalb der Sitzung nicht, wie lang das Protokoll ist: sie hat es nicht", async () => {
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    // Ben kommt nach einem Abbruch zurück; Annas Speichern landet, bevor er sich angemeldet hat.
    const ben = await s.open(file, BEN);
    store(6, copyOf(anna, 1));
    expect(saved(ben)).toEqual({ type: SAVED, index: 1 });
  });

  it("bleibt über einen Neustart des Servers ungespeichert", async () => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, undoTo(0));
    s.restart();
    const back = await s.comeBack(file, ANNA, anna.id);
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    expect(saved(back)).toMatchObject({ index: -1 });
  });
});

describe("ein Speichern über die Dateiroute", () => {
  it("nennt dem Relay die Kürzungen, die seine Kopie kennt", async () => {
    const hub = createHub({ access: async () => ({ version: 1, role: "owner" }) });
    const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
    const server = await startServer({ collab: { hub, upgradeWebSocket } });
    try {
      const cookie = await server.signUp("Anna");
      const form = new FormData();
      form.set("file", new File(["v1"], "geteilt.docx"));
      const created = await server.app.request("/api/files", {
        method: "POST",
        body: form,
        headers: { cookie },
      });
      const { id } = nodeSchema.parse(await created.json());
      const heard: Array<Record<string, unknown>> = [];
      const anna = (await hub.open(id, ANNA, (message) => heard.push(message))) as string;
      hub.message(anna, { type: "auth", user: { id: "anna" } });
      hub.message(anna, change(["a1", "a2"]));
      const copy = { baseVersion: 1, index: 2, key: heard[0]?.key as string, cuts: 0 };
      hub.message(anna, undoTo(0, ["n1", "n2"]));
      const put = await server.app.request(`/api/files/${id}/content`, {
        method: "PUT",
        body: "v1+a1+a2",
        headers: { cookie, ...sessionSaveHeaders(copy) },
      });
      expect(put.status).toBe(200);
      expect(last(heard, SAVED)).toEqual({ type: SAVED, index: -1, length: 2, cuts: 1 });
    } finally {
      await server.stop();
    }
  }, 20_000);
});

describe("Rückgängig, dann ein Neustart des Servers", () => {
  const comeBack = (anna: { id: string }) => s.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: -1 });
  /** Die neueste Version enthält noch „a2“, das nicht mehr im Protokoll steht. */
  const undone = async (length: number) => {
    const anna = await typedAndSaved(["a1", "a2"]);
    s.hub.message(anna.id, undoTo(length));
    expect(saved(anna)).toEqual({ type: SAVED, index: -1, length, cuts: 1 });
    return anna;
  };

  it.each([0, 1])("gilt weiter als ungespeichert, bis eine Version den Rest hält (%i)", async (length) => {
    const anna = await undone(length);
    s.restart();
    const back = await comeBack(anna);
    expect(saved(back)).toEqual({ type: SAVED, index: -1, length, cuts: 1 });
    store(7, copyOf(back, length));
    expect(saved(back)).toEqual({ type: SAVED, index: length, length, cuts: 1 });

    // Weiterarbeiten: Noch ein Rückgängig macht auch diese Version alt.
    s.hub.message(back.id, change(["n1"]));
    store(8, copyOf(back, length + 1));
    s.hub.message(back.id, undoTo(length));
    expect(saved(back)).toEqual({ type: SAVED, index: -1, length, cuts: 2 });
  });

  it("zählt ein Speichern mit dem aktuellen Stand sofort, auch wenn es vor dem Neustart begann", async () => {
    const anna = await undone(1);
    const before = copyOf(anna, 1);
    s.restart();
    const back = await comeBack(anna);
    store(7, { ...before, member: anna.id });
    expect(saved(back)).toMatchObject({ index: 1, length: 1, cuts: 1 });
  });

  it("hält eine Kopie von vor dem Rückgängig nicht für den neuesten Stand, obwohl das Protokoll so lang ist wie sie", async () => {
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1", "a2"]));
    const before = { baseVersion: 5, index: 2, key: anna.key, cuts: 0 };
    s.hub.message(anna.id, undoTo(0, ["n1", "n2"]));
    s.restart();
    const back = await comeBack(anna);
    store(6, { ...before, member: anna.id });
    expect(saved(back)).toEqual({ type: SAVED, index: -1, length: 2, cuts: 1 });
    // Erst eine Version mit n1 und n2 zählt.
    store(7, copyOf(back, 2));
    expect(saved(back)).toEqual({ type: SAVED, index: 2, length: 2, cuts: 1 });
  });

  it("zählt weiter, wenn die Sitzung vor dem Neustart schon beendet war", async () => {
    const anna = await undone(1);
    store(7, copyOf(anna, 1));
    s.hub.close(anna.id);
    s.fire();
    expect(s.rows("collab_changes", file)).toBe(0);
    s.restart();
    const back = await comeBack(anna);
    s.hub.message(back.id, change(["n1"]));
    expect(saved(back)).toMatchObject({ cuts: 1 });
    const before = copyOf(back, 1);
    s.hub.message(back.id, undoTo(0, ["n2"]));
    store(8, { ...before, baseVersion: 7 });
    expect(saved(back)).toEqual({ type: SAVED, index: -1, length: 1, cuts: 2 });
  });
});
