/** Die Speichern aus gemeinsamen Sitzungen (files-api SessionSaves): welche der Hub annimmt, und was danach gilt. */
import type { SessionSave, SessionSaves } from "@schreibzeug/files-api";
import type { Ended } from "./journal";
import { isAlone, isBehind, isSaver, type LastSavers, type Member } from "./last-saver";
import { isFrom, isOld } from "./restart";
import { markSaved, type Session, type Step, sessionMessage } from "./session";

type Hub = {
  sessions: Map<string, Session>;
  ended: ReadonlyMap<string, Ended>;
  awaiting: ReadonlySet<string>;
  storedAt: Map<string, number>;
  /** Wie viele Speichern jeder Datei laufen, von `begin` bis `stored` oder `abandon`. */
  saving: Map<string, number>;
  savers: LastSavers;
  membersOf: (
    fileId: string,
  ) => Array<[id: string, connection: Member & { send: (message: Record<string, unknown>) => void }]>;
  startSession: (fileId: string, version: number) => Session;
  apply: (fileId: string, from: string, step: (session: Session) => Step | null) => void;
};

export const savesOf = (hub: Hub): SessionSaves => {
  const { sessions, ended, awaiting, storedAt, saving, savers, membersOf, startSession, apply } = hub;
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

  return {
    /**
     * A save from a shared session starts: false when its copy is known to be old. Until it is stored
     * or abandoned, the file's session does not end. `newest` is the file's newest version.
     */
    begin: (fileId, save, newest) => {
      const open = sessions.get(fileId);
      const saver = open?.baseVersion === save.baseVersion ? undefined : savers.of(fileId, newest);
      if (saver && isSaver(saver, save) && isAlone(open, membersOf(fileId), saver)) resumed.add(fileId);
      else if (saver && !open && isBehind(saver, save)) return false;
      else if (isOld(open, ended.get(fileId), awaiting.has(fileId), save)) return false;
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
      savers.stored(fileId, version, sessions.get(fileId), save);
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
  };
};
