import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backup } from "../src/backup";
import { createHub } from "../src/collab/hub";
import { createJournal } from "../src/collab/journal";
import { ENGINE_CLOSE } from "../src/collab/limits";
import { connect } from "../src/db/database";
import { ANNA, BEN, change, type Journaled, last, startJournaled } from "./journal-harness";

const WRITER = resolve(import.meta.dirname, "fixtures/journal-writer.ts");

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

/** Startet den Schreiber und wartet, bis er mitten im Schreiben ist. */
const startWriter = async (path: string, fileId: string) => {
  const child = Bun.spawn([process.execPath, WRITER, path, fileId], { stdout: "pipe", stderr: "pipe" });
  const reader = child.stdout.getReader();
  const { value } = await reader.read();
  expect(new TextDecoder().decode(value)).toContain("schreibt");
  return child;
};

/** Das Protokoll, wie ein frisch gestarteter Hub es aus der Datenbank unter `path` lädt. */
const loadedLog = (path: string, fileId: string) => {
  const connection = connect(path);
  try {
    const hub = createHub({
      access: async () => ({ version: 5, role: "edit" }),
      journal: createJournal(connection.db),
    });
    return hub.session(fileId)?.changes.map(({ change }) => change) ?? [];
  } finally {
    connection.close();
  }
};

/** Ganze Nachrichten zu je drei Änderungen, lückenlos von vorn. */
const expectWholeMessages = (log: string[]) => {
  expect(log.length).toBeGreaterThan(0);
  expect(log.length % 3).toBe(0);
  expect(log).toEqual(log.map((_, i) => JSON.stringify(`c${i}`)));
};

describe("ein Absturz während des Mitschreibens", () => {
  it("verliert bei einem Fehler mitten in einer Nachricht die ganze Nachricht, und niemand bekommt sie", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1", "a2", "a3"]));
    // Die zweite Zeile der nächsten Nachricht scheitert, wie bei vollem Datenträger.
    s.db.$client.exec(
      "CREATE TRIGGER voll BEFORE INSERT ON collab_changes WHEN NEW.idx = 4 BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );
    const heard = ben.messages.length;
    s.hub.message(anna.id, change(["a4", "a5", "a6"]));

    expect(anna.messages.at(-1)).toMatchObject({ type: "drop", code: ENGINE_CLOSE.drop });
    expect(ben.messages.slice(heard)).toEqual([]);
    expect(s.hub.session(file)?.changes).toHaveLength(3);
    expect(s.rows("collab_changes", file)).toBe(3);
    expect(s.logged).toHaveLength(1);

    s.db.$client.exec("DROP TRIGGER voll");
    s.restart();
    const carla = await s.join(file, { id: "carla", name: "Carla" });
    expect(last(carla.messages, "authChanges")?.changes).toHaveLength(3);
  });

  it("hinterlässt nach einem harten Abbruch nur ganze Nachrichten", async () => {
    const file = s.addFile();
    const writer = await startWriter(s.path, file);
    writer.kill("SIGKILL");
    await writer.exited;
    s.restart();
    expectWholeMessages(s.hub.session(file)?.changes.map(({ change }) => change) ?? []);
  }, 30_000);

  it("bricht ein Backup im laufenden Betrieb nicht und sichert nur ganze Nachrichten", async () => {
    const file = s.addFile();
    const writer = await startWriter(s.path, file);
    const target = join(s.dir, "sicherung");
    try {
      const result = await backup({ dataDir: s.dir, target });
      expect(result).toEqual({ ok: true, blobs: 0 });
    } finally {
      writer.kill("SIGKILL");
      await writer.exited;
    }
    expectWholeMessages(loadedLog(join(target, "schreibzeug.db"), file));
  }, 30_000);
});
