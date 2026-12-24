import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

const CLOSING = { type: "schreibzeug:closing" };

describe("der Hub vor dem Ende des Servers", () => {
  it("sagt es allen, auch wer nur zusieht", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.setAccess(() => ({ version: 5, role: "view" }));
    const ben = await s.join(file, BEN);
    s.hub.announceClosing();
    expect(anna.messages.at(-1)).toEqual(CLOSING);
    expect(ben.messages.at(-1)).toEqual(CLOSING);
  });

  it("wartet auf die Antwort jedes Editors, höchstens eine Sekunde, und auf seinen offenen Text", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.announceClosing();
    expect(s.hub.awaitsSave()).toBe(true);

    // Anna tippt noch: Ihre Engine hat nichts gesendet, das Protokoll ist leer.
    s.hub.answerClosing(anna.id, { type: "schreibzeug:closing", pending: true });
    s.hub.answerClosing(ben.id, { type: "schreibzeug:closing", pending: false });
    s.advance(2_000);
    expect(s.hub.awaitsSave()).toBe(true);
    s.hub.answerClosing(anna.id, { type: "schreibzeug:closing", pending: false });
    expect(s.hub.awaitsSave()).toBe(false);
  });

  it("wartet auf einen Tab ohne Antwort, der die Nachricht nicht kennt, nur wegen des Protokolls", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.announceClosing();
    s.advance(1_001);
    expect(s.hub.awaitsSave()).toBe(false);
    s.hub.message(anna.id, change(["a1"]));
    expect(s.hub.awaitsSave()).toBe(true);
  });

  it("sagt es jedem einmal, auch wer sich erst danach verbindet", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.announceClosing();
    const ben = await s.join(file, BEN);
    s.hub.announceClosing();
    for (const { messages } of [anna, ben])
      expect(messages.filter(({ type }) => type === CLOSING.type)).toHaveLength(1);
  });

  it("wartet, solange jemand mit Schreibrecht Ungespeichertes in der Sitzung hat", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    expect(s.hub.awaitsSave()).toBe(false);
    s.hub.message(anna.id, change(["a1", "a2"]));
    expect(s.hub.awaitsSave()).toBe(true);

    // Eine Version mit nur einem Teil des Protokolls genügt nicht.
    const save = (index: number) => ({ baseVersion: 5, index, key: anna.key });
    s.hub.begin(file, save(1));
    s.hub.stored(file, 6, save(1));
    expect(s.hub.awaitsSave()).toBe(true);
    s.hub.begin(file, save(2));
    s.hub.stored(file, 7, save(2));
    expect(s.hub.awaitsSave()).toBe(false);
  });

  it("wartet nicht auf eine Sitzung, in der niemand mehr speichern kann", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.setAccess(() => ({ version: 5, role: "view" }));
    await s.join(file, BEN);
    s.hub.close(anna.id);
    expect(s.hub.awaitsSave()).toBe(false);
  });

  it("behält eine ganz gespeicherte Sitzung über den Neustart, bis ihre Wartezeit abläuft", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    const save = { baseVersion: 5, index: 1, key: anna.key };
    s.hub.begin(file, save);
    s.hub.stored(file, 6, save);
    s.setAccess(() => ({ version: 6, role: "edit" }));
    s.hub.closeAll();
    s.hub.close(anna.id); // der Socket meldet sein Ende danach
    s.restart();

    const back = await s.comeBack(file, ANNA, anna.id);
    expect(back.messages[0]).toEqual({ type: "schreibzeug:session", baseVersion: 5, key: anna.key });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1, indexUser: 1 });

    // Kommt niemand, endet sie, ohne dass etwas verloren ist: Die nächste beginnt an Version 6.
    s.hub.closeAll();
    s.restart();
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect((await s.open(file, BEN)).messages[0]).toMatchObject({ baseVersion: 6 });
  });
});
