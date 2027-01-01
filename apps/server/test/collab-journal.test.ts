import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENGINE_CLOSE, LOG_LIMITS } from "../src/collab/limits";
import { LOG_FULL } from "../src/collab/session";
import {
  ANNA,
  BEN,
  CARLA,
  change,
  IDLE_MS,
  type Journaled,
  last,
  NOW,
  startJournaled,
} from "./journal-harness";

/** Das Protokoll der Sitzung über einen Neustart: Wiederherstellen, zwei Tabs, Aufräumen, Obergrenze. */

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

describe("das Protokoll einer Sitzung nach einem Neustart", () => {
  it("gibt einer neuen Verbindung in authChanges das ganze Protokoll", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1", "a2"]));
    s.hub.message(anna.id, change(["a3"]));
    const before = s.hub.session(file)?.changes;
    expect(before).toHaveLength(3);

    s.restart();
    const ben = await s.join(file, BEN);
    expect(ben.messages[0]).toEqual({ type: "schreibzeug:session", baseVersion: 5, key: anna.key });
    expect(last(ben.messages, "authChanges")?.changes).toEqual(before);
    expect(last(ben.messages, "schreibzeug:saved")).toMatchObject({ index: 0, length: 3 });
  });

  it("stellt die Sitzung eines Editors wieder her, statt mit 4004 zu antworten", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));

    s.restart();
    const annaBack = await s.comeBack(file, ANNA, anna.id);
    const benBack = await s.comeBack(file, BEN, ben.id);
    expect(last(annaBack.messages, "error")).toBeUndefined();
    expect(last(annaBack.messages, "auth")).toMatchObject({ result: 1, indexUser: 1 });
    expect(last(benBack.messages, "auth")).toMatchObject({ result: 1, indexUser: 2 });

    // Weiter wie vor dem Neustart: Annas Änderung kommt bei Ben an und steht hinter seiner.
    s.hub.message(annaBack.id, change(["a1"]));
    expect(last(benBack.messages, "saveChanges")).toMatchObject({ changesIndex: 2 });
    // Wer neu dazukommt, bekommt einen Index hinter allen vergebenen (sdkjs CIdCounter).
    const carla = await s.join(file, CARLA);
    expect(last(carla.messages, "auth")).toMatchObject({ indexUser: 3 });
    expect(last(carla.messages, "authChanges")?.changes).toHaveLength(2);
  });

  it("schreibt keine Sperren mit: wer zurückkommt, meldet seine Blöcke wieder an", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, { type: "getLock", block: ["p1"] });
    s.hub.message(anna.id, change(["a1"]));

    s.restart();
    expect(s.hub.session(file)?.locks).toEqual({});
    const back = await s.comeBack(file, ANNA, anna.id, { block: ["p1"] });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    expect(Object.values(s.hub.session(file)?.locks ?? {})).toMatchObject([{ block: "p1", user: "anna1" }]);
  });

  it("zwei Tabs: ein Speichern aus der Sitzung zählt, eines aus einer anderen nicht", async () => {
    const file = s.addFile();
    const tab1 = await s.join(file, ANNA);
    const tab2 = await s.join(file, ANNA);
    s.hub.message(tab1.id, change(["a1"]));
    s.hub.message(tab2.id, change(["a2"]));

    s.restart();
    // Aus einer Sitzung an einer älteren Version: alt, die Dateiroute antwortet 409.
    expect(s.hub.begin(file, { baseVersion: 4, index: 7, key: crypto.randomUUID() })).toBe(false);
    // Aus einer anderen Sitzung an derselben Version: angenommen, aber von außen (#141).
    const other = { baseVersion: 5, index: 2, key: crypto.randomUUID() };
    expect(s.hub.begin(file, other)).toBe(true);
    s.hub.stored(file, 6, other);
    expect(s.hub.session(file)?.savedIndex).toBe(0);
    // Tab 1 speichert seine Kopie mit dem Schlüssel der Sitzung: Sie hält beide Änderungen.
    const own = { baseVersion: 5, index: 2, key: tab1.key };
    expect(s.hub.begin(file, own)).toBe(true);
    s.hub.stored(file, 7, own);
    expect(s.hub.session(file)?.savedIndex).toBe(2);

    // Auch das übersteht einen Neustart: Nichts ist mehr offen, die Sitzung endet nach der Wartezeit.
    s.restart();
    expect(s.hub.session(file)?.savedIndex).toBe(2);
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.hub.begin(file, { baseVersion: 5, index: 2, key: tab2.key })).toBe(false);
  });

  it("lässt nach einer ganz gespeicherten Sitzung die Wiederherstellung in die nächste zu", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.begin(file, { baseVersion: 5, index: 1, key: anna.key });
    s.hub.stored(file, 6, { baseVersion: 5, index: 1, key: anna.key });
    s.hub.close(anna.id);
    expect(s.hub.session(file)).toBeUndefined();

    s.restart();
    s.setAccess(() => ({ version: 6, role: "edit" }));
    const back = await s.comeBack(file, ANNA, anna.id);
    expect(back.messages[0]).toEqual({ type: "schreibzeug:session", baseVersion: 6, key: anna.key });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1, indexUser: 1 });
  });
});

describe("aufräumen", () => {
  it("löscht das Protokoll, sobald die Sitzung mit ganz gespeichertem Protokoll endet", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1", "a2"]));
    expect(s.rows("collab_changes", file)).toBe(2);
    s.hub.begin(file, { baseVersion: 5, index: 2, key: anna.key });
    s.hub.stored(file, 6, { baseVersion: 5, index: 2, key: anna.key });
    s.hub.close(anna.id);
    expect(s.rows("collab_changes", file)).toBe(0);
  });

  it("endet nach einem Neustart mit der Wartezeit, wenn eine gespeicherte Version das ganze Protokoll hält", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.begin(file, { baseVersion: 5, index: 1, key: anna.key });
    s.hub.stored(file, 6, { baseVersion: 5, index: 1, key: anna.key });

    s.restart();
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.rows("collab_changes", file)).toBe(0);
  });

  it("löscht eine Sitzung ganz, deren Wartezeit ohne Speichern abläuft, auch nach einem Neustart", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));

    s.restart();
    expect(s.timers.map(({ ms }) => ms)).toEqual([IDLE_MS]);
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    for (const table of ["collab_sessions", "collab_session_ids", "collab_changes"] as const)
      expect(s.rows(table, file)).toBe(0);
    const back = await s.comeBack(file, ANNA, anna.id);
    expect(last(back.messages, "error")).toMatchObject({ code: 4004 });
  });

  it("vergisst beim Start eine beendete Sitzung, die länger als die Wartezeit zurückliegt", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.close(anna.id);
    expect(s.rows("collab_sessions", file)).toBe(1);

    s.advance(IDLE_MS + 1);
    s.restart();
    expect(s.rows("collab_sessions", file)).toBe(0);
    expect(s.rows("collab_session_ids", file)).toBe(0);
  });
});

describe("die Obergrenze des Protokolls nach einem Neustart", () => {
  const drop = { type: "drop", code: ENGINE_CLOSE.drop, description: LOG_FULL };

  it("lädt ein Protokoll mit 100.000 Änderungen und nimmt keine weitere an", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(Array.from({ length: LOG_LIMITS.changes }, (_, i) => `c${i}`)));
    expect(s.rows("collab_changes", file)).toBe(LOG_LIMITS.changes);

    s.restart();
    expect(s.hub.session(file)?.changes.at(-1)?.change).toBe(`"c${LOG_LIMITS.changes - 1}"`);
    const back = await s.comeBack(file, ANNA, anna.id);
    s.hub.message(back.id, change(["one more"]));
    expect(back.messages.at(-1)).toEqual(drop);
    expect(s.rows("collab_changes", file)).toBe(LOG_LIMITS.changes);
  }, 60_000);

  it("lädt ein Protokoll mit 64 MiB und nimmt kein Byte mehr an", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    // Als JSON gespeichert: zwei Anführungszeichen mehr, zwei Bytes unter der Grenze.
    s.hub.message(anna.id, change(["x".repeat(LOG_LIMITS.bytes - 4)]));

    s.restart();
    const back = await s.comeBack(file, ANNA, anna.id);
    s.hub.message(back.id, change(["abc"]));
    expect(back.messages.at(-1)).toEqual(drop);
    s.hub.message(back.id, change([""]));
    expect(s.rows("collab_changes", file)).toBe(2);
    expect(s.hub.session(file)?.changes.at(0)?.time).toBe(NOW);
  }, 60_000);
});

describe("geerbte Kennungen nach einem Neustart", () => {
  it("lässt eine Kennung aus der vorigen Sitzung nicht in eine Version zurück, die ihre Kopie nicht hält", async () => {
    const file = s.addFile();
    // Sitzung 1: Anna tippt, ihr Editor speichert Version 6, dann bricht ihre Verbindung ab.
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.begin(file, { baseVersion: 5, index: 1, key: anna.key });
    s.hub.stored(file, 6, { baseVersion: 5, index: 1, key: anna.key });
    s.hub.close(anna.id);

    // Sitzung 2 an Version 6 erbt Annas Kennung; Ben tippt b1 und speichert Version 7.
    s.setAccess(() => ({ version: 6, role: "edit" }));
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));
    s.hub.begin(file, { baseVersion: 6, index: 1, key: ben.key });
    s.hub.stored(file, 7, { baseVersion: 6, index: 1, key: ben.key });

    // Der Server startet neu, und die Sitzung endet nach ihrer Wartezeit. Annas Kopie ist Version 6
    // ohne b1: Sie darf nicht in Version 7 zurück.
    s.restart();
    s.fire();
    s.setAccess(() => ({ version: 7, role: "edit" }));
    const back = await s.comeBack(file, ANNA, anna.id);
    expect(last(back.messages, "auth")).toBeUndefined();
    expect(last(back.messages, "error")).toMatchObject({ code: 4004 });
  });
});

describe("was eine Engine nach einem Neustart noch einmal sendet", () => {
  it("ersetzt mit deleteIndex, was sie vor dem Neustart ohne Antwort geschickt hatte", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1", "a2"]));
    // Vor dem Neustart mitgeschrieben, aber unbestätigt: Die Engine schickt es ab Index 1 noch einmal.
    s.restart();
    const back = await s.comeBack(file, ANNA, anna.id);
    s.hub.message(back.id, { ...change(["a2", "a3"]), deleteIndex: 1 });
    expect(last(back.messages, "drop")).toBeUndefined();
    const expected = ['"a1"', '"a2"', '"a3"'];
    expect(s.hub.session(file)?.changes.map(({ change }) => change)).toEqual(expected);

    s.restart();
    expect(s.hub.session(file)?.changes.map(({ change }) => change)).toEqual(expected);
  });
});

describe("wessen Kopie nach einem Neustart ganz ist", () => {
  it("lässt nicht zurück, wer vor der letzten Änderung ging", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(anna.id);
    s.hub.message(ben.id, change(["b1"]));
    s.hub.begin(file, { baseVersion: 5, index: 2, key: ben.key });
    s.hub.stored(file, 6, { baseVersion: 5, index: 2, key: ben.key });

    // Nach der Wartezeit endet die Sitzung; Annas Kopie hat b1 nicht, Bens schon.
    s.restart();
    s.fire();
    s.setAccess(() => ({ version: 6, role: "edit" }));
    const annaBack = await s.comeBack(file, ANNA, anna.id);
    expect(last(annaBack.messages, "error")).toMatchObject({ code: 4004 });
    const benBack = await s.comeBack(file, BEN, ben.id);
    expect(last(benBack.messages, "auth")).toMatchObject({ result: 1, indexUser: 2 });
  });
});

describe("eine Version von außen nach einem Neustart", () => {
  it("ersetzt das mitgeschriebene Protokoll der wartenden Sitzung durch das der neuen", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));

    // Nach dem Neustart wird Version 6 von außen gespeichert (ein Upload): Sie gewinnt.
    s.restart();
    s.setAccess(() => ({ version: 6, role: "edit" }));
    const ben = await s.join(file, BEN);
    expect(ben.messages[0]).toMatchObject({ baseVersion: 6 });
    s.hub.message(ben.id, change(["b1"]));
    expect(last(ben.messages, "drop")).toBeUndefined();

    s.restart();
    expect(s.hub.session(file)?.baseVersion).toBe(6);
    expect(s.hub.session(file)?.changes.map(({ change }) => change)).toEqual(['"b1"']);
  });
});
