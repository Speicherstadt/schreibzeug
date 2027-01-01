/** Speichern und was das Relay dazu sagt (collab/saves.ts), für jeden Weg zu einer neuen Version. */
import type { SessionSave, SessionSaves } from "@schreibzeug/files-api";
import type { Database } from "../db/database";
import { fail, type Result } from "../result";
import type { Accessible } from "./access";
import * as repository from "./repository";

type Saving = {
  db: Database;
  relay: SessionSaves | undefined;
  userId: string;
  id: string;
  /** Was das Speichern über seine Sitzung sagt; null ohne. */
  save: SessionSave | null;
};

/**
 * Führt `store` aus, wenn das Relay die Version annimmt, und sagt ihm, was daraus wurde. Dazwischen wartet nichts,
 * also kommt kein anderes Speichern dazwischen.
 */
export const storeThroughRelay = (saving: Saving, store: () => Result<Accessible>): Result<Accessible> => {
  const { db, relay, userId, id, save } = saving;
  if (!relay) return store();
  // Ohne das Recht dazu verriete die Antwort, ob gerade jemand etwas ändert. Die neueste Version erst jetzt: Seit die
  // Anfrage kam, kann eine dazugekommen sein.
  const file = repository.requireFile(db, userId, id, "edit");
  if (!file.ok) return file;
  const newest = file.value.node.version ?? undefined;
  const versionOf = (saved: Result<Accessible>) => (saved.ok ? saved.value.node.version : null);
  if (!save || save.replaces) {
    if (!relay.mayReplace(id, save, newest))
      return fail("conflict", save ? "changed_since" : "not_all_saved");
    const saved = store();
    const version = versionOf(saved);
    if (version !== null) relay.replaced(id, version, save);
    return saved;
  }
  if (!relay.begin(id, save, newest)) return fail("conflict", "session_gone");
  let version: number | null = null;
  try {
    const saved = store();
    version = versionOf(saved);
    return saved;
  } finally {
    // A begun save always ends (saves.ts `begin`).
    if (version === null) relay.abandon(id);
    else relay.stored(id, version, save);
  }
};
