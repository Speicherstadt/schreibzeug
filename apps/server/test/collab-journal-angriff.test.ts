import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nodes } from "../src/db/schema";
import { ANNA, BEN, change, type Journaled, last, startJournaled, TABLES } from "./journal-harness";

/** Angriffe auf das mitgeschriebene Protokoll: Jeder Test schlägt fehl, wenn die Lücke da ist. */

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

describe("das mitgeschriebene Protokoll gegen Angriffe", () => {
  it("gibt die Sitzungskennung einer anderen Person auch nach dem Neustart nicht her", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));

    s.restart();
    // Ben kennt Annas Kennung (sie steht in jeder connectState-Nachricht) und will ihren Index.
    const ben = await s.comeBack(file, BEN, anna.id);
    expect(last(ben.messages, "error")).toMatchObject({ code: 4004 });
    expect(last(ben.messages, "auth")).toBeUndefined();
    expect(s.hub.session(file)?.participants).toEqual([]);
  });

  it("nimmt die Sitzungskennung einer anderen Datei nicht an", async () => {
    const mine = s.addFile("meine.docx");
    const other = s.addFile("andere.docx");
    const anna = await s.join(mine, ANNA);
    await s.join(other, BEN);
    s.hub.message(anna.id, change(["a1"]));

    s.restart();
    const back = await s.comeBack(other, ANNA, anna.id);
    expect(last(back.messages, "error")).toMatchObject({ code: 4004 });
  });

  it("lässt nach dem Entzug der Freigabe niemanden mit alter Kennung zurück und zeigt kein Protokoll", async () => {
    const file = s.addFile();
    await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["geheim"]));

    s.restart();
    s.setAccess((_, user) => (user === BEN.id ? null : { version: 5, role: "edit" }));
    const back = await s.comeBack(file, BEN, ben.id);
    expect(back.refused).toBe(true);
    expect(back.messages).toEqual([]);
  });

  it("nimmt nach dem Wechsel auf Lesen auch bei der Wiederherstellung keine Änderung an", async () => {
    const file = s.addFile();
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));

    s.restart();
    s.setAccess(() => ({ version: 5, role: "view" }));
    const back = await s.comeBack(file, BEN, ben.id);
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    s.hub.message(back.id, change(["b2"]));
    expect(s.hub.session(file)?.changes).toHaveLength(1);
    expect(s.rows("collab_changes", file)).toBe(1);
  });

  it("löscht das Protokoll mit der Datei und schreibt danach nichts mehr dazu", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    expect(s.rows("collab_changes", file)).toBe(1);

    // Endgültig gelöscht (Papierkorb geleert), während der Editor noch offen ist.
    s.db.delete(nodes).where(eq(nodes.id, file)).run();
    for (const table of TABLES) expect(s.rows(table, file)).toBe(0);
    s.hub.message(anna.id, change(["a2"]));
    for (const table of TABLES) expect(s.rows(table, file)).toBe(0);

    s.restart();
    expect(s.hub.session(file)).toBeUndefined();
  });
});
