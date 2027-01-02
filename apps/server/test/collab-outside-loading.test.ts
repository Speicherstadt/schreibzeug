import { afterEach, beforeEach, expect, it } from "vitest";
import { LOADING_LIMIT_MS } from "../src/collab/loading";
import { ANNA, BEN, change, type Journaled, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

/** Annas Browser ist weg, ihre Änderung steht nur im Protokoll; Ben öffnet die Datei gerade. */
const loading = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(["a1"]));
  s.hub.close(anna.id);
  return { file, ben: await s.open(file, BEN) };
};

it("eine Version von außen wartet auch auf jemanden, der die Datei gerade öffnet und das Ungespeicherte speichern wird", async () => {
  const { file, ben } = await loading();
  expect(s.hub.mayReplace(file, null, 5)).toBe(false);
  s.hub.message(ben.id, { type: "auth", user: { id: BEN.id }, openCmd: { url: "blob:ben" } });
  expect(JSON.stringify(ben.messages)).toContain("a1");
  const save = { baseVersion: 5, index: 1, key: ben.key, cuts: 0, member: ben.id, account: BEN.id };
  expect(s.hub.begin(file, save, 5)).toBe(true);
  s.hub.stored(file, 6, save);
  expect(s.hub.mayReplace(file, null, 6)).toBe(true);
});

it("sie wartet nicht auf jemanden, dessen Engine das Relay beim Anmelden abgewiesen hat", async () => {
  const { file, ben } = await loading();
  s.hub.message(ben.id, { type: "auth", user: { id: BEN.id }, sessionId: "aus einer anderen Sitzung" });
  expect(s.hub.session(file)?.participants).toEqual([]);
  expect(s.hub.mayReplace(file, null, 5)).toBe(true);
});

it("sie wartet nicht auf jemanden, der die Datei nur zum Ansehen öffnet", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(["a1"]));
  s.hub.close(anna.id);
  s.setAccess(() => ({ version: 5, role: "view" }));
  await s.open(file, BEN);
  expect(s.hub.mayReplace(file, null, 5)).toBe(true);
});

it("sie wartet nicht länger auf eine Engine, die sich nie anmeldet, als deren Editor das Öffnen versucht", async () => {
  const { file } = await loading();
  s.advance(60_000);
  expect(s.hub.mayReplace(file, null, 5)).toBe(false);
  s.advance(LOADING_LIMIT_MS - 60_000);
  expect(s.hub.mayReplace(file, null, 5)).toBe(true);
});
