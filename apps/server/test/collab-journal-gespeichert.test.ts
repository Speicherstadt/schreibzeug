import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
    s.hub.message(back.id, change(["a2"]));
    expect(s.hub.begin(file, { ...save, index: 3 })).toBe(true);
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
