/**
 * Ein Server, der ohne Pause Änderungen annimmt und mitschreibt, bis er hart beendet wird
 * (collab-journal-absturz.test.ts). Jede Nachricht trägt drei Änderungen; nach dem Abbruch muss
 * das Protokoll aus ganzen Nachrichten bestehen.
 *
 *   bun apps/server/test/fixtures/journal-writer.ts <datenbank> <datei-id>
 */
import { createHub } from "../../src/collab/hub";
import { createJournal } from "../../src/collab/journal";
import { connect } from "../../src/db/database";

const [path, fileId] = process.argv.slice(2);
if (!path || !fileId) throw new Error("Usage: journal-writer.ts <database> <file id>");

const { db } = connect(path);
const hub = createHub({ access: async () => ({ version: 5, role: "edit" }), journal: createJournal(db) });
const id = await hub.open(fileId, { id: "anna", name: "Anna" }, () => {});
if (!id) throw new Error("File not found");
hub.message(id, { type: "auth", user: { id: "anna" } });

// Unter der Obergrenze von 100.000 Änderungen bleiben; der Test beendet den Prozess vorher.
for (let message = 0; message < 30_000; message++) {
  const changes = [0, 1, 2].map((part) => `c${message * 3 + part}`);
  hub.message(id, {
    type: "saveChanges",
    changes: JSON.stringify(changes),
    startSaveChanges: true,
    endSaveChanges: true,
  });
  if (message === 50) console.log("schreibt");
  // Lässt die Ausgabe hinaus, damit der Test weiß, dass geschrieben wird.
  if (message % 50 === 0) await Bun.sleep(1);
}
console.log("fertig");
