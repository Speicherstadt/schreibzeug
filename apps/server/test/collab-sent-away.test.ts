import { afterEach, beforeEach, expect, it } from "vitest";
import { LOG_LIMITS } from "../src/collab/limits";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

/** Anna fügt so viel ein, dass das Protokoll voll ist: Das Relay nimmt es nicht an und schickt ihre Engine weg. */
const fullLog = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(anna.id, change(["a1"]));
  s.hub.message(anna.id, change(Array.from({ length: LOG_LIMITS.changes }, () => "a2")));
  expect(last(anna.messages, "drop")).toBeDefined();
  s.hub.close(anna.id);
  const session = { baseVersion: 5, index: 1, key: anna.key, cuts: 0 };
  return { file, ben, copy: { ...session, member: anna.id, replaces: true }, session };
};

it("ihre Kopie tritt an die Stelle der Sitzung, und wer weiterarbeitet, öffnet sie", async () => {
  const { file, ben, copy, session } = await fullLog();
  expect(s.hub.mayReplace(file, copy, 5)).toBe(true);
  s.hub.replaced(file, 6, copy);
  expect(ben.messages.at(-1)).toMatchObject({ type: "schreibzeug:session", baseVersion: 6 });
  // Bens Kopie ohne ihren Text verdrängt sie nicht mehr.
  expect(s.hub.begin(file, { ...session, member: ben.id }, 6)).toBe(false);
});

it("hat Ben inzwischen etwas geändert, geht beides nicht: Sie verdrängte seinen Text", async () => {
  const { file, ben, copy } = await fullLog();
  s.hub.message(ben.id, change(["b1"]));
  expect(s.hub.mayReplace(file, copy, 5)).toBe(false);
  expect(s.hub.begin(file, copy, 5)).toBe(false);
});

it("ist Ben danach gegangen, ohne zu speichern, wird sie eine Version, aber seine Änderung bleibt in der Sitzung", async () => {
  const { file, ben, copy, session } = await fullLog();
  s.hub.message(ben.id, change(["b1"]));
  s.hub.close(ben.id);
  expect(s.hub.mayReplace(file, copy, 5)).toBe(false);
  const save = { ...session, member: copy.member };
  expect(s.hub.begin(file, save, 5)).toBe(true);
  s.hub.stored(file, 6, save);
  expect(s.hub.session(file)).toMatchObject({
    baseVersion: 5,
    savedIndex: 1,
    changes: [{}, { change: '"b1"' }],
  });
});
