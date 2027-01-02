import { afterEach, beforeEach, expect, it } from "vitest";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

const undoSecond = (annaId: string) => s.hub.message(annaId, { ...change([]), deleteIndex: 1 });

it("wer getrennt war, kommt nicht mit einer zurückgenommenen Änderung zurück, auch wenn von derselben Sendung etwas bleibt", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["bleibt", "weg"]));
  s.hub.close(ben.id);
  s.advance(5000);
  undoSecond(anna.id);
  expect(s.hub.session(file)?.changes).toHaveLength(1);
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
});

it("wer erst nach dem Zurücknehmen dazukam, kommt nach einem Abriss zurück", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(["bleibt", "weg"]));
  s.advance(5000);
  undoSecond(anna.id);
  const ben = await s.join(file, BEN);
  s.hub.close(ben.id);
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "auth")?.result).toBe(1);
});

it("und auch, wenn Anna danach weiterschrieb", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(["bleibt", "weg"]));
  s.advance(5000);
  undoSecond(anna.id);
  s.hub.message(anna.id, change(["neu"]));
  const ben = await s.join(file, BEN);
  s.hub.close(ben.id);
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "auth")?.result).toBe(1);
});

it("wer getrennt war, kommt auch nach einem Neustart des Servers nicht damit zurück", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["bleibt", "weg"]));
  s.hub.close(ben.id);
  undoSecond(anna.id);
  s.restart();
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
});

it("auch nicht, wenn an der Stelle schon etwas Neues steht, in derselben Millisekunde", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["bleibt", "weg"]));
  s.hub.close(ben.id);
  undoSecond(anna.id);
  s.hub.message(anna.id, change(["neu"]));
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
});

it("auch nicht, wenn davor noch mehr zurückgenommen ist: Die neue Änderung hat auch nicht die Zeit der letzten davon", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["bleibt", "weg", "auch weg"]));
  s.hub.close(ben.id);
  undoSecond(anna.id);
  s.hub.message(anna.id, change(["neu"]));
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
});

it("wer eine Änderung verpasst hat, kommt nicht zurück, auch wenn die davor aus derselben Millisekunde ist", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["eins"]));
  s.hub.close(ben.id);
  s.hub.message(anna.id, change(["zwei"]));
  const back = await s.comeBack(file, BEN, ben.id);
  expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
});

/** Anna nimmt „weg“ zurück, schreibt „neu“, und Version 6 hält alles; dann sind alle getrennt. */
const savedAfterUndo = async (benRole: "edit" | "view", benWatches: boolean) => {
  const file = s.addFile();
  const access = (version: number) =>
    s.setAccess((_file, user) => ({ version, role: user === BEN.id ? benRole : "edit" }));
  access(5);
  const anna = await s.join(file, ANNA);
  const early = benWatches ? await s.join(file, BEN) : null;
  s.hub.message(anna.id, change(["weg"]));
  s.hub.message(anna.id, { ...change([]), deleteIndex: 0 });
  const ben = early ?? (await s.join(file, BEN));
  s.hub.message(anna.id, change(["neu"]));
  const save = { baseVersion: 5, key: anna.key, index: 1, cuts: 1, member: anna.id };
  expect(s.hub.begin(file, save, 5)).toBe(true);
  s.hub.stored(file, 6, save);
  access(6);
  s.hub.close(ben.id);
  s.hub.close(anna.id);
  expect(s.hub.session(file)).toBeUndefined();
  return s.comeBack(file, BEN, ben.id);
};

it("wer erst nach dem Zurücknehmen dazukam und alles hat, kommt auch in die nächste Sitzung", async () => {
  const back = await savedAfterUndo("edit", false);
  expect(last(back.messages, "auth")?.result).toBe(1);
});

it("und wer beim Zurücknehmen zusah und danach Neues bekam, auch", async () => {
  const back = await savedAfterUndo("view", true);
  expect(last(back.messages, "auth")?.result).toBe(1);
});
