import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANNA, BEN, CARLA, change, type Journaled, last, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

const CLOSING = "schreibzeug:closing";

describe("der Hub vor dem Ende des Servers", () => {
  it("bittet zuerst, wer zuletzt geändert hat, die anderen nacheinander und nicht, wer nur zusieht", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    const carla = await s.join(file, CARLA);
    s.setAccess(() => ({ version: 5, role: "view" }));
    const viewer = await s.join(file, { id: "dora", name: "Dora" });
    s.hub.message(anna.id, change(["a1"]));
    s.hub.message(ben.id, change(["b1"]));

    s.hub.announceClosing();
    const asked = [ben, anna, carla].map(({ messages }) => last(messages, CLOSING)?.saveAfter as number);
    expect(asked[0]).toBe(0);
    // Mit Abstand: Speichert der Erste, ist für die anderen nichts mehr zu tun. Zwei zugleich wären zwei Versionen.
    expect((asked[1] as number) - (asked[0] as number)).toBeGreaterThanOrEqual(1_500);
    expect((asked[2] as number) - (asked[1] as number)).toBeGreaterThanOrEqual(1_500);
    expect(last(viewer.messages, CLOSING)).toEqual({ type: CLOSING });
  });

  it("wartet, solange eine Version nicht das ganze Protokoll hält oder ein Speichern läuft", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    expect(s.hub.awaitsSave()).toBe(false);
    s.hub.message(anna.id, change(["a1", "a2"]));
    expect(s.hub.awaitsSave()).toBe(true);

    const save = (index: number) => ({ baseVersion: 5, index, key: anna.key });
    s.hub.begin(file, save(1));
    s.hub.stored(file, 6, save(1));
    expect(s.hub.awaitsSave()).toBe(true);
    s.hub.begin(file, save(2));
    s.hub.stored(file, 7, save(2));
    expect(s.hub.awaitsSave()).toBe(false);

    s.hub.begin(file, save(2));
    expect(s.hub.awaitsSave()).toBe(true);
    s.hub.abandon(file);
    expect(s.hub.awaitsSave()).toBe(false);
  });

  it("wartet nicht auf eine Sitzung, in der niemand mehr speichern kann", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    s.setAccess(() => ({ version: 5, role: "view" }));
    await s.join(file, CARLA);
    s.hub.close(anna.id);
    expect(s.hub.awaitsSave()).toBe(true);
    // Eine ausgefallene Engine meldet sich ab, ihr Socket bleibt offen (docs/internals/collaboration-saving.md).
    s.hub.message(ben.id, { type: "close" });
    expect(s.hub.awaitsSave()).toBe(false);
  });

  it("behält eine ganz gespeicherte Sitzung für ihre Editoren, auch wenn deren Sockets vor dem Prozess enden", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    const save = { baseVersion: 5, index: 1, key: anna.key };
    s.hub.begin(file, save);
    s.hub.stored(file, 6, save);
    s.setAccess(() => ({ version: 6, role: "edit" }));
    s.hub.letGo();
    s.hub.close(anna.id);
    s.restart();

    const back = await s.comeBack(file, ANNA, anna.id);
    expect(back.messages[0]).toEqual({ type: "schreibzeug:session", baseVersion: 5, key: anna.key });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1, indexUser: 1 });
  });
});
