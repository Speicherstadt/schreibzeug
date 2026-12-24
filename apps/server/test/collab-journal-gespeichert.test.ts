import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nodes } from "../src/db/schema";
import { ANNA, BEN, CARLA, change, type Journaled, last, NOW, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

/** Eine Sitzung an Version 5, deren ganzes Protokoll Version 6 hält, mit allen noch verbunden. */
const savedSession = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["a1"]));
  s.hub.message(ben.id, change(["b1"]));
  const save = { baseVersion: 5, index: 2, key: anna.key };
  s.hub.begin(file, save);
  s.hub.stored(file, 6, save);
  s.setAccess(() => ({ version: 6, role: "edit" }));
  return { file, anna, ben, save };
};

describe("eine ganz gespeicherte Sitzung nach einem Neustart (#288)", () => {
  it("nimmt ihre Editoren wieder auf, und was sie danach schreiben, kommt an", async () => {
    const { file, anna, ben } = await savedSession();
    s.restart();
    // Dieselbe Basisversion: Eine andere hieße für den Editor neu öffnen (editor-core `restarted`).
    const annaBack = await s.comeBack(file, ANNA, anna.id);
    const benBack = await s.comeBack(file, BEN, ben.id);
    const start = { type: "schreibzeug:session", baseVersion: 5, key: anna.key };
    expect([annaBack.messages[0], benBack.messages[0]]).toEqual([start, start]);
    expect(last(annaBack.messages, "auth")).toMatchObject({ result: 1, indexUser: 1 });
    expect(last(annaBack.messages, "schreibzeug:saved")).toMatchObject({ index: 2 });

    s.hub.message(annaBack.id, change(["a2"]));
    expect(last(benBack.messages, "saveChanges")).toMatchObject({ syncChangesIndex: 3 });
    expect(s.hub.session(file)?.changes.map(({ change }) => change)).toEqual(['"a1"', '"b1"', '"a2"']);
  });

  it("gibt auch einer neuen Person die Basisversion und das ganze Protokoll", async () => {
    const { file } = await savedSession();
    s.restart();
    const carla = await s.join(file, CARLA);
    expect(carla.messages[0]).toMatchObject({ baseVersion: 5 });
    expect(last(carla.messages, "authChanges")?.changes).toHaveLength(2);
  });

  it("lässt keine Kopie herein, der eine Änderung fehlt, und keine fremde", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(anna.id);
    s.advance(5_000);
    s.hub.message(ben.id, change(["b1"]));
    const save = { baseVersion: 5, index: 2, key: ben.key };
    s.hub.begin(file, save);
    s.hub.stored(file, 6, save);
    s.setAccess(() => ({ version: 6, role: "edit" }));

    s.restart();
    // Anna hat Bens Änderung nie gesehen (docscoapi.js `lastOtherSaveTime`, -1 ohne fremde Änderung).
    const annaBack = await s.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: -1 });
    expect(last(annaBack.messages, "error")).toMatchObject({ code: 4004 });
    const stranger = await s.comeBack(file, CARLA, ben.id);
    expect(last(stranger.messages, "error")).toMatchObject({ code: 4004 });
    const benBack = await s.comeBack(file, BEN, ben.id, { lastOtherSaveTime: NOW });
    expect(last(benBack.messages, "auth")).toMatchObject({ result: 1, indexUser: 2 });
  });

  it("lässt keine Kopie herein, der eine Änderung aus derselben Sekunde fehlt", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    s.advance(900);
    s.hub.message(ben.id, change(["b2"]));
    const save = { baseVersion: 5, index: 2, key: ben.key };
    s.hub.begin(file, save);
    s.hub.stored(file, 6, save);
    s.setAccess(() => ({ version: 6, role: "edit" }));

    s.restart();
    // Anna hat nur b1: Käme sie herein, gälte ihr nächstes Speichern ohne b2 als das ganze Protokoll.
    const annaBack = await s.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW });
    expect(last(annaBack.messages, "error")).toMatchObject({ code: 4004 });
  });

  it("nimmt kein Speichern an, solange niemand zurück ist: Die Kopie kann alt sein oder mehr halten", async () => {
    const { file, anna, save } = await savedSession();
    s.restart();
    // Eine Kopie ohne b1 verdrängte es als neueste Version; eine ganze kann Text halten, der nie
    // gesendet wurde und den das nächste Speichern aus der Sitzung überschriebe.
    expect(s.hub.begin(file, { ...save, index: 1 })).toBe(false);
    expect(s.hub.begin(file, save)).toBe(false);
    // Auch nicht von einem Editor, der verbunden, aber mit 4004 abgewiesen ist.
    const refused = await s.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: -1 });
    expect(last(refused.messages, "error")).toMatchObject({ code: 4004 });
    expect(s.hub.begin(file, { ...save, index: 1 })).toBe(false);

    const back = await s.comeBack(file, ANNA, anna.id);
    // Wieder in der Sitzung darf sie auch speichern, ohne etwas geändert zu haben.
    expect(s.hub.begin(file, { ...save, member: back.id })).toBe(true);
    s.hub.abandon(file);
    s.hub.message(back.id, change(["a2"]));
    expect(s.hub.begin(file, { ...save, index: 3, member: back.id })).toBe(true);
  });

  it("nimmt auch danach keine Kopie von vor dem Neustart an: Sie kann Text halten, der nie gesendet wurde", async () => {
    const { file, anna, ben, save } = await savedSession();
    s.restart();
    const benBack = await s.comeBack(file, BEN, ben.id);
    // Annas Kopie hält das ganze Protokoll und mehr. Bens nächstes Speichern überschriebe das Mehr.
    expect(s.hub.begin(file, { ...save, member: anna.id })).toBe(false);
    // Ein Editor, der seine Kennung noch nicht mitschickt, könnte dieselbe Kopie haben.
    expect(s.hub.begin(file, save)).toBe(false);
    expect(s.hub.begin(file, { ...save, member: "erfunden" })).toBe(false);
    s.hub.message(benBack.id, change(["b2"]));
    expect(s.hub.begin(file, { ...save, member: anna.id })).toBe(false);

    // Ben ist seit dem Neustart dabei: Er speichert, auch wenn seine Verbindung wieder abbricht.
    s.hub.close(benBack.id);
    expect(s.hub.begin(file, { ...save, index: 3, member: benBack.id })).toBe(true);
  });

  it("nimmt aus einer Sitzung mit Ungespeichertem weiter jede Kopie an: Sie kann die einzige sein", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.restart();
    expect(s.hub.begin(file, { baseVersion: 5, index: 1, key: anna.key, member: anna.id })).toBe(true);
    s.hub.abandon(file);
    expect(s.hub.begin(file, { baseVersion: 5, index: 1, key: anna.key })).toBe(true);
  });

  it("nimmt auch aus einer Sitzung ohne Änderungen kein Speichern an, solange niemand zurück ist", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.restart();
    // Die Kopie kann Text halten, der nie gesendet wurde: Wer danach kommt, sähe ihn nicht und überschriebe ihn.
    expect(s.hub.begin(file, { baseVersion: 5, index: 0, key: anna.key })).toBe(false);
  });

  it("lässt sich von jemandem, der nur ansehen darf, weder für alte Kopien öffnen noch beenden", async () => {
    const { file, anna, save } = await savedSession();
    s.restart();
    s.setAccess((_, user) => ({ version: 6, role: user === CARLA.id ? "view" : "edit" }));
    const carla = await s.join(file, CARLA);
    expect(s.hub.begin(file, { ...save, index: 1 })).toBe(false);
    s.hub.close(carla.id);

    const annaBack = await s.comeBack(file, ANNA, anna.id);
    expect(annaBack.messages[0]).toMatchObject({ baseVersion: 5 });
    expect(last(annaBack.messages, "auth")).toMatchObject({ result: 1, indexUser: 1 });
  });

  it("endet nach der Wartezeit auch, wenn inzwischen nur jemand zum Ansehen da war", async () => {
    const { file } = await savedSession();
    s.restart();
    s.setAccess(() => ({ version: 6, role: "view" }));
    s.hub.close((await s.join(file, CARLA)).id);
    expect(s.hub.session(file)).toBeDefined();
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.rows("collab_changes", file)).toBe(0);
  });

  it("schickt einem abgewiesenen Editor keine Änderungen mehr, nur noch, was gespeichert ist", async () => {
    const { file, anna, ben, save } = await savedSession();
    s.restart();
    s.advance(5_000);
    const benBack = await s.comeBack(file, BEN, ben.id);
    s.hub.message(benBack.id, change(["b2"]));
    // Anna kommt nach Bens Änderung zurück: Ihre Engine ist endgültig getrennt, der Socket bleibt offen.
    const refused = await s.comeBack(file, ANNA, anna.id);
    expect(last(refused.messages, "error")).toMatchObject({ code: 4004 });

    // Zählte ihr Editor b3 mit (editor-core session-progress.ts `seen`), speicherte er seine Kopie ohne
    // b2 und b3 als eine, die beide hält: Das Protokoll gälte als gespeichert und ginge verloren.
    s.hub.message(benBack.id, change(["b3"]));
    expect(last(refused.messages, "saveChanges")).toBeUndefined();
    s.hub.begin(file, { ...save, index: 4 });
    s.hub.stored(file, 7, { ...save, index: 4 });
    expect(last(refused.messages, "schreibzeug:saved")).toMatchObject({ index: 4 });
  });

  it("zählt nach zwei Neustarts nicht als ganz, wer schon beim ersten nicht zurückkam", async () => {
    const { file, anna, ben, save } = await savedSession();
    s.restart();
    const benBack = await s.comeBack(file, BEN, ben.id);
    s.hub.message(benBack.id, change(["b2"]));
    s.hub.begin(file, { ...save, index: 3 });
    s.hub.stored(file, 7, { ...save, index: 3 });

    s.restart();
    s.fire();
    // Annas Kopie hat b2 nicht: Sie darf nicht in die Sitzung an Version 7, Bens schon.
    s.setAccess(() => ({ version: 7, role: "edit" }));
    expect(last((await s.comeBack(file, ANNA, anna.id)).messages, "error")).toMatchObject({ code: 4004 });
    expect(last((await s.comeBack(file, BEN, benBack.id)).messages, "auth")).toMatchObject({ result: 1 });
  });

  it("merkt sich über zwei Neustarts, wessen Kopie ganz ist", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(anna.id);
    s.hub.message(ben.id, change(["b1"]));
    const save = { baseVersion: 5, index: 2, key: ben.key };
    s.hub.begin(file, save);
    s.hub.stored(file, 6, save);

    s.restart();
    s.restart();
    s.fire();
    s.setAccess(() => ({ version: 6, role: "edit" }));
    expect(last((await s.comeBack(file, ANNA, anna.id)).messages, "error")).toMatchObject({ code: 4004 });
    expect(last((await s.comeBack(file, BEN, ben.id)).messages, "auth")).toMatchObject({ result: 1 });
  });

  it("endet ohne Fehler, wenn die Datei inzwischen endgültig gelöscht ist", async () => {
    const { file } = await savedSession();
    s.restart();
    s.db.delete(nodes).where(eq(nodes.id, file)).run();
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.logged).toEqual([]);
  });

  it("wartet nicht weiter, wenn eine Version von außen sie abgelöst hat", async () => {
    const { file } = await savedSession();
    s.restart();
    s.setAccess(() => ({ version: 7, role: "view" }));
    s.hub.close((await s.join(file, CARLA)).id);
    expect(s.hub.session(file)).toBeUndefined();
  });

  it("weicht einer Version, die inzwischen von außen kam", async () => {
    const { file } = await savedSession();
    s.restart();
    s.setAccess(() => ({ version: 7, role: "edit" }));
    expect((await s.join(file, CARLA)).messages[0]).toMatchObject({ baseVersion: 7 });
    expect(s.rows("collab_changes", file)).toBe(0);
  });

  it("endet nach der Wartezeit, wenn niemand kommt, und nimmt ihr Protokoll mit", async () => {
    const { file, save } = await savedSession();
    s.restart();
    expect(s.rows("collab_changes", file)).toBe(2);
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.rows("collab_changes", file)).toBe(0);
    expect(s.hub.begin(file, save)).toBe(false);
  });
});

describe("eine verlassene Sitzung ohne Neustart", () => {
  it("nimmt von einem abgewiesenen Editor keine Kopie an, der eine gespeicherte Änderung fehlt", async () => {
    const { file, anna, ben, save } = await savedSession();
    s.hub.close(anna.id);
    s.advance(5_000);
    s.hub.message(ben.id, change(["b2"]));
    s.hub.begin(file, { ...save, index: 3 });
    s.hub.stored(file, 7, { ...save, index: 3 });
    s.setAccess(() => ({ version: 7, role: "edit" }));
    expect(last((await s.comeBack(file, ANNA, anna.id)).messages, "error")).toMatchObject({ code: 4004 });

    // Solange Ben da ist, zählt ihr Index: Sein Editor sieht ihn und speichert das ganze Protokoll wieder.
    expect(s.hub.begin(file, { ...save, index: 2 })).toBe(true);
    s.hub.abandon(file);
    // Annas offener Socket hält die Sitzung, aber niemand speicherte b2 nach.
    s.hub.close(ben.id);
    expect(s.hub.begin(file, { ...save, index: 2 })).toBe(false);
    // Auch niemand, der nur ansehen darf.
    s.setAccess(() => ({ version: 7, role: "view" }));
    await s.join(file, CARLA);
    expect(s.hub.begin(file, { ...save, index: 2 })).toBe(false);
  });

  it("nimmt von einem Editor, der nicht mehr teilnimmt, nur eine Kopie an, der nichts fehlt", async () => {
    const { file, anna, ben, save } = await savedSession();
    s.hub.message(anna.id, { type: "close" });
    // Ihr Rest darf noch in eine Version, solange er nichts verdrängt.
    expect(s.hub.begin(file, { ...save, member: anna.id })).toBe(true);
    s.hub.abandon(file);
    s.hub.message(ben.id, change(["b2"]));
    expect(s.hub.begin(file, { ...save, member: anna.id })).toBe(false);
    // Wer teilnimmt, speichert auch, während die anderen weiterschreiben: Sie speichern danach selbst.
    expect(s.hub.begin(file, { ...save, member: ben.id })).toBe(true);
  });

  it("nimmt ein laufendes Speichern an, auch wenn inzwischen alle gegangen sind: Sonst hielte keine Version den Text", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    // Annas Speichern läuft (nur a1), Ben schreibt noch b1, dann gehen beide.
    const save = { baseVersion: 5, index: 1, key: anna.key, member: anna.id };
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    // Solange Ben da ist, speichert er das ganze Protokoll selbst.
    expect(s.hub.begin(file, save)).toBe(false);
    s.hub.close(ben.id);
    expect(s.hub.begin(file, save)).toBe(true);
    s.hub.stored(file, 6, save);
    // b1 bleibt offen: Wer als Nächstes öffnet, bekommt es.
    expect(s.hub.session(file)).toMatchObject({ savedIndex: 1, changes: [{}, { change: '"b1"' }] });
    // Eine Kopie, der eine schon gespeicherte Änderung fehlt, verdrängte sie.
    expect(s.hub.begin(file, { ...save, index: 0 })).toBe(false);
  });

  it("nimmt es auch an, wenn nur noch jemand zum Ansehen da ist: Der speichert nichts nach", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.setAccess((_, user) => ({ version: 5, role: user === CARLA.id ? "view" : "edit" }));
    await s.join(file, CARLA);
    s.hub.message(anna.id, change(["a1"]));
    const save = { baseVersion: 5, index: 1, key: anna.key, member: anna.id };
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    s.hub.close(ben.id);
    expect(s.hub.begin(file, save)).toBe(true);
  });

  it("nimmt ein Speichern an, während dessen die Verbindung kurz weg war und wiederkam", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    // Annas Editor nennt die Kennung vom Beginn des Speicherns; Umwandeln und Hochladen dauern.
    const save = { baseVersion: 5, index: 1, key: anna.key, member: anna.id };
    s.hub.close(anna.id);
    const back = await s.comeBack(file, ANNA, anna.id);
    s.hub.message(ben.id, change(["b1"]));
    expect(last(back.messages, "saveChanges")).toMatchObject({ syncChangesIndex: 2 });
    expect(s.hub.begin(file, save)).toBe(true);
  });

  it("nimmt es auch an, wenn dazwischen der Server neu startete", async () => {
    const { file, anna, save } = await savedSession();
    s.restart();
    await s.comeBack(file, ANNA, anna.id);
    expect(s.hub.begin(file, { ...save, member: anna.id })).toBe(true);
  });

  it("speichert die Kopie aus einer Sitzung, die er nicht mehr kennt, wie lang das neue Protokoll auch ist", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(anna.id);
    s.fire();
    const ben = await s.join(file, BEN);
    expect(ben.key).not.toBe(anna.key);
    s.hub.message(ben.id, change(["b1", "b2"]));
    // Annas Kopie ist die einzige ihrer Änderungen, und ihr Index zählt in einem anderen Protokoll.
    expect(s.hub.begin(file, { baseVersion: 5, index: 1, key: anna.key, member: anna.id })).toBe(true);
  });

  it("schickt einer Engine, die sich mit „close“ abmeldet, keine Änderungen mehr", async () => {
    const { file, anna, ben } = await savedSession();
    // docscoapi.js `_onDrop` → `disconnect`: Die Engine meldet sich ab, der Socket bleibt offen.
    s.hub.message(anna.id, { type: "close" });
    s.hub.message(ben.id, change(["b2"]));
    expect(last(ben.messages, "connectState")?.participants).toHaveLength(1);
    expect(last(anna.messages, "saveChanges")).toMatchObject({ syncChangesIndex: 2 });
    expect(s.hub.session(file)?.changes).toHaveLength(3);
  });

  it("nimmt ein weiteres Speichern an, auch wenn ein spätes ihr Protokoll schon ganz hält", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(anna.id);
    const save = { baseVersion: 5, index: 1, key: anna.key };
    expect(s.hub.begin(file, save)).toBe(true);
    s.hub.stored(file, 6, save);
    expect(s.hub.begin(file, save)).toBe(true);
  });

  it("nimmt von einem getrennten Editor keine Kopie von vor einem Rückgängig an, so lang das Protokoll auch ist", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    // Ben nimmt b1 zurück und schreibt b2: wieder eine Änderung, aber eine andere als in Annas Kopie.
    s.hub.message(ben.id, { ...change(["b2"]), deleteIndex: 0 });
    const old = { baseVersion: 5, index: 1, key: anna.key, member: anna.id, cuts: 0 };
    expect(s.hub.begin(file, old)).toBe(false);
    // Auch nicht, wenn Ben gespeichert hat und nur noch jemand zum Ansehen da ist: b2 ginge verloren.
    s.setAccess((_, user) => ({ version: 5, role: user === CARLA.id ? "view" : "edit" }));
    await s.join(file, CARLA);
    const save = { baseVersion: 5, index: 1, key: ben.key, member: ben.id, cuts: 1 };
    expect(s.hub.begin(file, save)).toBe(true);
    s.hub.stored(file, 6, save);
    s.hub.close(ben.id);
    expect(s.hub.begin(file, old)).toBe(false);
  });
});
