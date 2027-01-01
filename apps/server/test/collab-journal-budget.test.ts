import { afterEach, describe, expect, it } from "vitest";
import { LOAD_BUDGET, LOG_LIMITS } from "../src/collab/limits";
import { ANNA, change, type Journaled, last, startJournaled, TABLES } from "./journal-harness";

/**
 * Beim Start lädt der Hub höchstens LOAD_BUDGET an Protokollen, die zuletzt geänderten
 * Sitzungen zuerst; der Rest bleibt in der Datenbank, bis seine Wartezeit abläuft.
 */

const KIB = 1024;
let s: Journaled;
afterEach(() => s.stop());

/** Eine Sitzung mit einer ungespeicherten Änderung von `bytes` Zeichen, eine Minute nach der vorigen. */
const sessionWith = async (bytes: number) => {
  const file = s.addFile(`datei-${crypto.randomUUID()}.docx`);
  const anna = await s.join(file, ANNA);
  s.advance(60_000);
  // Als JSON gespeichert: zwei Anführungszeichen mehr.
  s.hub.message(anna.id, change(["x".repeat(bytes - 2)]));
  return { file, anna };
};

const loadedBytes = (files: string[]) =>
  files
    .flatMap((file) => s.hub.session(file)?.changes ?? [])
    .reduce((sum, { change: text }) => sum + text.length, 0);

describe("das Laden beim Start", () => {
  it("bleibt im Budget und lädt die zuletzt geänderten Sitzungen zuerst", async () => {
    s = await startJournaled({ loadBudget: 250 * KIB });
    const oldest = await sessionWith(100 * KIB);
    const middle = await sessionWith(100 * KIB);
    const newest = await sessionWith(100 * KIB);

    s.restart();
    expect(s.hub.session(newest.file)).toBeDefined();
    expect(s.hub.session(middle.file)).toBeDefined();
    expect(s.hub.session(oldest.file)).toBeUndefined();
    expect(loadedBytes([oldest.file, middle.file, newest.file])).toBeLessThanOrEqual(250 * KIB);
    // Nicht geladen heißt nicht gelöscht: Die Zeilen bleiben bis zum Ende der Wartezeit.
    expect(s.rows("collab_changes", oldest.file)).toBe(1);
  });

  it("lädt Ungespeichertes vor einer neueren Sitzung, die eine Version schon ganz hält", async () => {
    s = await startJournaled({ loadBudget: 150 * KIB });
    const unsaved = await sessionWith(100 * KIB);
    const saved = await sessionWith(100 * KIB);
    const save = { baseVersion: 5, index: 1, key: saved.anna.key };
    s.hub.begin(saved.file, save);
    s.hub.stored(saved.file, 6, save);

    s.restart();
    expect(s.hub.session(unsaved.file)).toBeDefined();
    expect(s.hub.session(saved.file)).toBeUndefined();
  });

  it("stellt geladene Sitzungen wieder her und antwortet nicht geladenen mit 4004", async () => {
    s = await startJournaled({ loadBudget: 150 * KIB });
    const older = await sessionWith(100 * KIB);
    const newer = await sessionWith(100 * KIB);

    s.restart();
    const loaded = await s.comeBack(newer.file, ANNA, newer.anna.id);
    expect(last(loaded.messages, "auth")).toMatchObject({ result: 1 });
    const skipped = await s.comeBack(older.file, ANNA, older.anna.id);
    expect(last(skipped.messages, "error")).toMatchObject({ code: 4004 });
    // Die neue Sitzung der Datei ersetzt das alte Protokoll.
    expect(s.rows("collab_changes", older.file)).toBe(0);
  });

  it("räumt nicht geladene Sitzungen nach der Wartezeit weg", async () => {
    s = await startJournaled({ loadBudget: 150 * KIB });
    const older = await sessionWith(100 * KIB);
    const newer = await sessionWith(100 * KIB);

    s.restart();
    s.fire();
    for (const table of TABLES) {
      expect(s.rows(table, older.file)).toBe(0);
      expect(s.rows(table, newer.file)).toBe(0);
    }
  });

  it("gelingt mit vielen und mit übergroßen Protokollen", async () => {
    s = await startJournaled({ loadBudget: 64 * KIB });
    const files = [];
    for (let i = 0; i < 40; i++) files.push((await sessionWith(10 * KIB)).file);
    const huge = await sessionWith(200 * KIB);

    s.restart();
    expect(s.hub.session(huge.file)).toBeUndefined();
    expect(files.filter((file) => s.hub.session(file)).length).toBe(6);
    expect(loadedBytes([...files, huge.file])).toBeLessThanOrEqual(64 * KIB);
  });

  it("lädt mit dem eingestellten Budget jedes einzelne Protokoll bis zu seiner Obergrenze", () => {
    // In UTF-8 ist ein UTF-16-Zeichen höchstens drei Bytes.
    expect(LOAD_BUDGET.bytes).toBeGreaterThanOrEqual(3 * LOG_LIMITS.bytes);
    expect(LOAD_BUDGET.changes).toBeGreaterThanOrEqual(LOG_LIMITS.changes);
  });
});

describe("Angriffe auf das Budget", () => {
  /** Eine Sitzung mit einer ungespeicherten Änderung aus `text`, eine Minute nach der vorigen. */
  const sessionOf = async (changes: string[]) => {
    const file = s.addFile(`datei-${crypto.randomUUID()}.docx`);
    const anna = await s.join(file, ANNA);
    s.advance(60_000);
    s.hub.message(anna.id, change(changes));
    return file;
  };

  it("zählt Zeichen außerhalb der BMP nicht weniger als LOG_LIMITS", async () => {
    s = await startJournaled({ loadBudget: 150 * KIB });
    // Ein Emoji ist in JavaScript zwei Zeichen (UTF-16), für SQLite `length()` eines.
    const emoji = "\u{1F600}".repeat((100 * KIB - 2) / 2);
    const older = await sessionOf([emoji]);
    const newer = await sessionOf([emoji]);

    s.restart();
    expect(loadedBytes([older, newer])).toBeLessThanOrEqual(150 * KIB);
  });

  it("lädt nicht beliebig viele Änderungen, nur weil jede klein ist", async () => {
    s = await startJournaled();
    // Jede Änderung ist ein Objekt im Speicher; gezählt würde nur ihr Text, ein Zeichen.
    const files = [];
    for (let i = 0; i < 5; i++)
      files.push(await sessionOf(Array.from({ length: LOG_LIMITS.changes }, () => "")));
    for (const file of files) expect(s.rows("collab_changes", file)).toBe(LOG_LIMITS.changes);

    s.restart();
    const loaded = files.flatMap((file) => s.hub.session(file)?.changes ?? []).length;
    // Wie bei den Bytes: vier Protokolle an ihrer Obergrenze.
    expect(loaded).toBeLessThanOrEqual(4 * LOG_LIMITS.changes);
  });
});
