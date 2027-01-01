/** Speichern und was das Relay dazu sagt (collab/saves.ts), für jeden Weg zu einer neuen Version. */
import type { SessionSave, SessionSaves } from "@schreibzeug/files-api";
import { admit } from "../collab/admission";
import type { Database } from "../db/database";
import type { Result } from "../result";
import type { Accessible } from "./access";
import { requireFile } from "./repository";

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
export const storeThroughRelay = (
  { db, relay, userId, id, save }: Saving,
  store: () => Result<Accessible>,
): Result<Accessible> => {
  // Ohne das Recht dazu verriete die Antwort, ob gerade jemand etwas ändert. Die neueste Version erst jetzt: Seit die
  // Anfrage kam, kann eine dazugekommen sein.
  const file = requireFile(db, userId, id, "edit");
  if (!file.ok) return file;
  const admitted = admit(relay, id, save, file.value.node.version ?? undefined);
  if (!admitted.ok) return admitted;
  const attempt = () => {
    try {
      return store();
    } catch (error) {
      admitted.value(null);
      throw error;
    }
  };
  const saved = attempt();
  admitted.value(saved.ok ? saved.value.node.version : null);
  return saved;
};
