/** Die Speichern aus gemeinsamen Sitzungen (files-api SessionSaves): welche der Hub annimmt, und was danach gilt. */
import type { SessionSave, SessionSaves } from "@schreibzeug/files-api";
import type { Ended } from "./journal";
import { isAlone, isBehind, type LastSavers, type Member } from "./last-saver";
import { isFrom, isOld } from "./restart";
import { asHeld, hasUnsavedChanges, markSaved, type Session, type Step, sessionMessage } from "./session";

type Hub = {
  sessions: Map<string, Session>;
  ended: Map<string, Ended>;
  awaiting: ReadonlySet<string>;
  /** Die Verbindungen, deren Engine noch lädt (hub.ts `loading`). */
  loading: ReadonlySet<string>;
  storedAt: Map<string, number>;
  /** Wie viele Speichern jeder Datei laufen, von `begin` bis `stored` oder `abandon`. */
  saving: Map<string, number>;
  savers: LastSavers;
  membersOf: (
    fileId: string,
  ) => Array<[id: string, connection: Member & { send: (message: Record<string, unknown>) => void }]>;
  startSession: (fileId: string, version: number) => Session;
  /** Beendet die Sitzung (hub.ts `end`). */
  end: (fileId: string, last: Ended) => void;
  apply: (fileId: string, from: string, step: (session: Session) => Step | null) => void;
};

/** Ob die Kopie alles hält, was im Protokoll steht, und nichts, was nicht mehr darin steht. */
const holdsAll = (open: Session, save: SessionSave): boolean =>
  asHeld(open, save).index === open.changes.length && (save.cuts ?? open.cuts) === open.cuts;

export const savesOf = (hub: Hub): SessionSaves => {
  const { sessions, ended, awaiting, loading, storedAt, saving, savers } = hub;
  const { membersOf, startSession, end, apply } = hub;
  /** Die Dateien, deren Speichern gerade von jemandem kommt, dessen Sitzung zu Ende ist (last-saver.ts). */
  const resumed = new Set<string>();

  const countDown = (fileId: string) => {
    const left = (saving.get(fileId) ?? 0) - 1;
    if (left > 0) saving.set(fileId, left);
    else saving.delete(fileId);
  };

  /** Seine Kopie ist jetzt `version`: Wer die davor vor sich hat, öffnet neu (editor-core `restarted`). */
  const startOver = (fileId: string, version: number) => {
    const session = startSession(fileId, version);
    sessions.set(fileId, session);
    for (const [, { send }] of membersOf(fileId)) send(sessionMessage(session));
  };

  /** Die Dateien, für die gerade eine Version geschrieben wird, mit der die Sitzung endet (`mayReplace`). */
  const replacing = new Set<string>();

  /** Was für eine Kopie gilt: Ihre Sitzung nimmt sie an, mit ihr beginnt die nächste, oder sie ist alt. */
  const standingOf = (fileId: string, save: SessionSave, newest?: number): "current" | "resumed" | "old" => {
    const open = sessions.get(fileId);
    const saver = isFrom(open, save) ? undefined : savers.of(fileId, newest);
    if (saver && savers.mayFollow(saver, save) && isAlone(open, membersOf(fileId), saver)) return "resumed";
    const couldFollow = !open || open.baseVersion === save.baseVersion;
    if (saver && couldFollow && isBehind(saver, save)) return "old";
    if (isOld(open, ended.get(fileId), awaiting.has(fileId), save)) return "old";
    // Ihre Sitzung verfiel, und die offene begann an derselben Version: Hat darin noch niemand etwas geändert, geht es
    // mit der Kopie weiter. Sonst steht sie nur unter den Versionen, denn sie kann die einzige ihrer Änderungen sein.
    return open && !isFrom(open, save) && open.changes.length === 0 ? "resumed" : "current";
  };

  /**
   * Ob die Kopie alles hält, was jetzt gilt. Anders als beim Speichern zählt nicht, dass sie die einzige ihrer
   * Änderungen sein kann: Abgelehnt ist nur, was aus ihr gemacht wurde, sie selbst lässt sich weiter speichern.
   */
  const holdsNewest = (fileId: string, from: SessionSave, newest?: number): boolean => {
    const open = sessions.get(fileId);
    const standing = standingOf(fileId, from, newest);
    if (open) {
      const isNewest = newest === undefined || newest === storedAt.get(fileId);
      return (
        standing === "resumed" ||
        (standing === "current" && isFrom(open, from) && holdsAll(open, from) && isNewest)
      );
    }
    const isSame = newest === undefined || newest === from.baseVersion;
    // Niemand hat seither gespeichert, und sie hält nichts von anderen, auch nichts Zurückgenommenes.
    if (isSame && from.index === 0 && from.cuts === ended.get(fileId)?.cuts) return true;
    return standing !== "old" && (isSame || savers.of(fileId, newest) !== undefined);
  };

  /**
   * Ob alles gespeichert ist, oder niemand mehr da, der das Ungespeicherte speichern könnte: Dann geht eine Version
   * von außen vor, wie beim Öffnen (hub.ts `open`). Wer die Datei zum Bearbeiten gerade erst lädt, bekommt das
   * Protokoll noch und speichert es.
   */
  const isSettled = (fileId: string): boolean => {
    const open = sessions.get(fileId);
    if (!open || !hasUnsavedChanges(open)) return true;
    const isLoading = membersOf(fileId).some(([id, { viewer }]) => !viewer && loading.has(id));
    return !isLoading && open.participants.every(({ view }) => view);
  };

  return {
    /**
     * A save from a shared session starts: false when its copy is known to be old. Until it is stored
     * or abandoned, the file's session does not end. `newest` is the file's newest version.
     */
    begin: (fileId, save, newest) => {
      const standing = standingOf(fileId, save, newest);
      if (standing === "old" || replacing.has(fileId)) return false;
      if (standing === "resumed") resumed.add(fileId);
      saving.set(fileId, (saving.get(fileId) ?? 0) + 1);
      return true;
    },

    /**
     * A save begun was stored as `version`, holding the first `index` changes of its session's log
     * (the save's SESSION_SAVE_HEADER); one from another session is a version from outside. Told by
     * the save itself, so it counts even when the client's connection dropped meanwhile. A session
     * nobody is in waits for the next person or close.
     */
    stored: (fileId, version, save: SessionSave) => {
      countDown(fileId);
      savers.stored(fileId, version, save, !isFrom(sessions.get(fileId), save));
      if (resumed.delete(fileId) && sessions.has(fileId)) return startOver(fileId, version);
      if (!isFrom(sessions.get(fileId), save)) return;
      storedAt.set(fileId, version);
      apply(fileId, "", (session) => markSaved(session, save));
    },

    /** A save begun stored nothing (it failed). */
    abandon: (fileId) => {
      resumed.delete(fileId);
      countDown(fileId);
    },

    mayReplace: (fileId, from, newest) => {
      if (replacing.has(fileId) || !(from ? holdsNewest(fileId, from, newest) : isSettled(fileId)))
        return false;
      replacing.add(fileId);
      return true;
    },

    replaced: (fileId, version, from) => {
      replacing.delete(fileId);
      if (version === null) return;
      // Zuerst, was gespeichert ist: Sonst hielten die anderen Editoren ihre Änderungen für verloren.
      if (from && isFrom(sessions.get(fileId), from))
        apply(fileId, "", (session) => markSaved(session, from));
      savers.outside(fileId, version);
      const session = sessions.get(fileId);
      if (!session) return;
      if (membersOf(fileId).length > 0) return startOver(fileId, version);
      // Im Journal bleibt, dass sie zu Ende ist: So kommt auch nach einem Neustart keine Kopie aus ihr zurück.
      const { baseVersion, key, cuts } = session;
      const last = { ids: [], version, baseVersion, key, cuts };
      ended.set(fileId, last);
      end(fileId, last);
    },
  };
};
