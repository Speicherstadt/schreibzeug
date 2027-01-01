/** Ein Speichern beim Relay anmelden, auf jedem Weg zu einer neuen Version (files/session-save.ts, apps/local app.ts). */
import type { SessionSave, SessionSaves } from "@schreibzeug/files-api";
import { fail, ok, type Result } from "../result";

/** Sagt dem Relay, was daraus wurde: die neue Version, oder null, wenn nichts gespeichert ist. */
export type Done = (version: number | null) => void;

/**
 * Ob das Relay die Version annimmt: eine aus der Sitzung (`save`), eine aus ihrem Dokument gemachte
 * (`SessionSave.replaces`) oder eine von außen (null). Danach muss `Done` kommen, auch nach einem Fehler.
 */
export const admit = (
  relay: SessionSaves | undefined,
  id: string,
  save: SessionSave | null,
  newest?: number,
): Result<Done> => {
  if (!relay) return ok(() => {});
  if (!save || save.replaces) {
    if (!relay.mayReplace(id, save, newest))
      return fail("conflict", save ? "changed_since" : "not_all_saved");
    return ok((version) => version !== null && relay.replaced(id, version, save));
  }
  if (!relay.begin(id, save, newest)) return fail("conflict", "session_gone");
  return ok((version) => (version === null ? relay.abandon(id) : relay.stored(id, version, save)));
};
