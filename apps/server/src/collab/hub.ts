import type { SessionSave } from "@schreibzeug/files-api";
import { CHANGING, withUser } from "./incoming";
import { createJoinWaits, type Leaving, waitingFirst } from "./joining";
import { type Ended, type Journal, NO_JOURNAL } from "./journal";
import { dropMessage, ENGINE_CLOSE, SOCKET_CLOSE } from "./limits";
import { accepts, endedOf, isOld, restoreLoaded, startAfter } from "./restart";
import { forOutsider } from "./saved-log";
import {
  admitWaiting,
  disconnect,
  giveUpSave,
  hasUnsavedChanges,
  type Incoming,
  licenseMessage,
  markSaved,
  type Outgoing,
  receive,
  type Session,
  type Step,
  sessionMessage,
  stopWaiting,
} from "./session";
import { createWaits, unrefTimer } from "./waits";

/** Sends one message to one connection. */
export type Send = (message: Record<string, unknown>) => void;

/**
 * Who is connected, as the server knows them from the session, and the id of that sign-in session:
 * when it ends, the connection does.
 */
export type HubUser = { id: string; name: string; session?: string };

/** What the user may do with a file: its newest version, and whether they may change it. */
export type FileAccess = { version: number; role: "owner" | "edit" | "view" };

export type HubDeps = {
  /**
   * The file outside the trash as the user may use it, or null when they may not open it: every
   * connection is checked, also to a session that is already open, and again on `revalidate`.
   */
  access: (fileId: string, userId: string) => Promise<FileAccess | null>;
  now?: () => number;
  /** How long a session nobody is in waits, with unsaved changes or after a restart (IDLE_SESSION_MS). */
  idleMs?: number;
  /** Runs `run` after `ms`; returns what cancels it. */
  setTimer?: (run: () => void, ms: number) => () => void;
  /** Ob es eine Version der Datei noch gibt (files/thinning.ts `hasVersion`); ohne gibt es jede. */
  hasVersion?: (fileId: string, version: number) => boolean;
  /** Wo das Protokoll mitgeschrieben wird (journal.ts); ohne lebt es nur im Speicher. */
  journal?: Journal;
};

/**
 * How long a session nobody is in keeps changes no stored version holds, for a client to restore
 * them or the next person to save them; after a restart also one with everything stored, for its
 * editors to go on in it. A client that lost its connection gives up after some 90 seconds
 * (editor-core collab.ts); after that the changes would only hold memory.
 */
export const IDLE_SESSION_MS = 60 * 60 * 1000;

/**
 * Sendet jeder Verbindung zur Datei, was sie aus einem Schritt von `from` bekommt: was andere
 * auslösen, ganz nur, wer in der Sitzung ist (saved-log.ts `forOutsider`). Eine abgewiesene Engine
 * lässt ihren Socket offen, übernimmt aber nichts mehr (docscoapi.js `_onDrop`): Zählte ihr Editor
 * fremde Änderungen mit, speicherte er seine alte Kopie als eine, die sie hält.
 */
const deliver = (
  { participants, overdue }: Session,
  from: string,
  out: Outgoing[],
  members: Array<[string, { send: Send }]>,
): void => {
  const joined = new Set(participants.map(({ connectionId }) => connectionId));
  for (const { connectionId } of overdue) joined.delete(connectionId); // joining.ts `Overdue`
  const tell = (next: Outgoing, id: string, send: Send): void => {
    const { to, message } = next;
    if (to === "one" ? id !== next.id : to === "self" ? id !== from : to === "others" && id === from) return;
    const heard = id === from || joined.has(id) || to === "one" ? message : forOutsider(message);
    if (heard) send(heard);
  };
  for (const next of out) for (const [id, { send }] of members) tell(next, id, send);
};

/** Closes one connection's socket. */
export type Close = (code: number, reason: string) => void;

type Connection = { fileId: string; user: HubUser; viewer: boolean; send: Send; close: Close };

/**
 * Whether a save comes from this session: by its version and its key, or by its version alone from
 * an editor loaded before sessions had a key (files-api SessionSave).
 */
const isFrom = (session: { baseVersion: number; key: string } | undefined, save: SessionSave) =>
  session?.baseVersion === save.baseVersion && (save.key === undefined || save.key === session.key);

/** Zählt um eins herunter; bei null fällt der Eintrag weg. */
const countDown = (counts: Map<string, number>, key: string) => {
  const left = (counts.get(key) ?? 0) - 1;
  if (left > 0) counts.set(key, left);
  else counts.delete(key);
};

/**
 * Warum eine Engine gehen muss, deren Änderung nicht mitgeschrieben werden konnte (journal.ts): wie bei
 * vollem Protokoll, mit ihrer Kopie zum Herunterladen.
 */
export const NOT_RECORDED = "The change could not be stored on the server. Download the document.";

/**
 * Holds the sessions of all open files and delivers what session.ts decides. A session starts
 * with the first connection to a file, at the file's newest version, and ends with the last one,
 * unless its log holds changes no stored version has: then it waits for the next connection, which
 * opens the same version, replays them and saves them (or, after a lost connection, restores),
 * unless a newer version was stored meanwhile. After a restart every open session waits (`awaiting`).
 * Messages are handled one at a time per process, which keeps the order of the change log.
 */
export const createHub = ({
  access,
  now = Date.now,
  idleMs = IDLE_SESSION_MS,
  setTimer = unrefTimer,
  hasVersion = () => true,
  journal = NO_JOURNAL,
}: HubDeps) => {
  const sessions = new Map<string, Session>();
  const connections = new Map<string, Connection>();
  /**
   * The newest version an open session knows holds its document: the one it started at, or one its
   * own clients stored (`stored`, told by the save). Another version is from outside.
   */
  const storedAt = new Map<string, number>();
  /** Of each open session, the connections that left after its last change: their copies are whole. */
  const leftSinceChange = new Map<string, string[]>();
  /**
   * A file's last session that ended with everything stored: the session ids whose copies are the
   * version it stored, and that version. A client whose connection dropped comes back with one, and
   * may restore into the next session at that version (DocsCoServer refuses a restore only for a
   * changed document or locks, DocsCoServer.js auth).
   */
  const ended = new Map<string, Ended>();
  /** How many sessions each file has had in this process: which one a session is. */
  const generations = new Map<string, number>();
  /**
   * Die Dateien, deren Sitzung seit einem Neustart auf ihre Editoren wartet: Noch niemand, der
   * bearbeiten darf, nimmt teil. So lange endet sie nicht vor ihrer Wartezeit, auch wenn jemand nur
   * hineinschaut, und ganz gespeichert nimmt sie kein Speichern an (restart.ts `isOld`).
   */
  const awaiting = new Set<string>();

  const membersOf = (fileId: string) =>
    [...connections.entries()].filter(([, connection]) => connection.fileId === fileId);

  const apply = (fileId: string, from: string, step: (session: Session) => Step | null) => {
    const session = sessions.get(fileId);
    const result = session && step(session);
    if (!session || !result) return;
    if (!accepts(journal, session, result.session, storedAt.get(fileId) ?? session.baseVersion)) {
      connections.get(from)?.send(dropMessage(ENGINE_CLOSE.drop, NOT_RECORDED));
      return void sessions.set(fileId, giveUpSave(session, from));
    }
    sessions.set(fileId, result.session);
    // Auch ein `unLockDocument` ändert es, wenn die Engine beim Umstellen etwas zurücknimmt.
    if (result.session.changes !== session.changes) leftSinceChange.set(fileId, []);
    if (result.session.participants.some(({ view }) => !view)) awaiting.delete(fileId);
    deliver(result.session, from, result.out, membersOf(fileId));
    joinWaits.follow(fileId, result.session.waitingFor);
    // Ein eigener Schritt: Was eben an die anderen ging, haben die Neuen mit dem Protokoll.
    apply(fileId, "", (current) => admitWaiting(current, now()));
  };

  /** How many saves of each file's session are under way (`begin` to `stored` or `abandon`). */
  const saving = new Map<string, number>();
  const saveDone = (fileId: string) => countDown(saving, fileId);

  /** Of each session nobody is in, its wait (`waitIdle`). */
  const idle = createWaits(setTimer, idleMs);

  /**
   * Die Sitzung ist zu Ende: mit `last`, weil eine Version ihr ganzes Protokoll hält, das dann aus
   * dem Journal geht; ohne, mit Änderungen, die keine Version hält und die verloren sind.
   */
  const end = (fileId: string, last?: Ended) => {
    sessions.delete(fileId);
    storedAt.delete(fileId);
    leftSinceChange.delete(fileId);
    awaiting.delete(fileId);
    idle.stop(fileId);
    if (last) journal.end(fileId, last, now());
    else journal.forget(fileId);
  };

  /**
   * A session nobody is in waits IDLE_SESSION_MS for someone; then it ends, with changes no stored
   * version holds lost, unless a save is still under way.
   */
  const waitIdle = (fileId: string) => {
    const expire = () => {
      const session = sessions.get(fileId);
      if (!session || membersOf(fileId).length > 0) return;
      if (saving.has(fileId)) return waitIdle(fileId);
      awaiting.delete(fileId);
      if (hasUnsavedChanges(session)) end(fileId);
      else settle(fileId);
    };
    idle.start(fileId, expire);
  };

  /**
   * When the last person leaves, the session ends if a stored version holds its whole log and no
   * save is under way (one that lands later would be the newest version, and may hold less), and it
   * is not still waiting for its editors after a restart. Otherwise it waits (`waitIdle`).
   */
  const settle = (fileId: string) => {
    const session = sessions.get(fileId);
    if (!session || membersOf(fileId).length > 0) return;
    if (hasUnsavedChanges(session) || saving.has(fileId) || awaiting.has(fileId)) {
      waitIdle(fileId);
      return;
    }
    const version = storedAt.get(fileId) ?? session.baseVersion;
    const last = endedOf(session, leftSinceChange.get(fileId) ?? [], version);
    ended.set(fileId, last);
    end(fileId, last);
  };

  const startSession = (fileId: string, version: number): Session => {
    const last = ended.get(fileId);
    ended.delete(fileId);
    awaiting.delete(fileId);
    generations.set(fileId, (generations.get(fileId) ?? 0) + 1);
    storedAt.set(fileId, version);
    const session = startAfter(journal, fileId, version, last);
    // Die geerbten Kennungen haben die Version, an der sie beginnt.
    leftSinceChange.set(
      fileId,
      session.issued.map(({ sessionId }) => sessionId),
    );
    return session;
  };

  /** A connection is gone: its locks are freed, and the session may end. */
  const leave = (connectionId: string) => {
    const connection = connections.get(connectionId);
    if (!connection) return;
    apply(connection.fileId, connectionId, (session) => disconnect(session, connectionId, now()));
    connections.delete(connectionId);
    leftSinceChange.get(connection.fileId)?.push(connectionId);
    journal.left(connection.fileId, connectionId, sessions.get(connection.fileId)?.changes.length ?? 0);
    settle(connection.fileId);
  };

  /**
   * Sends connections away for good, those who wait first (joining.ts `waitingFirst`): their engine gets
   * `drop` and stops reconnecting (limits.ts dropMessage), they leave the session at once, so nothing more
   * reaches them or comes from them, and their sockets close.
   */
  const eject = (leaving: Leaving[], engineCode: number, socketCode: number) => {
    for (const { id, reason } of waitingFirst(leaving, [...sessions.values()])) {
      const connection = connections.get(id);
      if (!connection) continue;
      connection.send(dropMessage(engineCode, reason));
      leave(id);
      connection.close(socketCode, reason);
    }
  };

  const joinWaits = createJoinWaits(setTimer, (fileId) => apply(fileId, "", stopWaiting));

  /** Sends away the connections whose sign-in ended (sdkjs shows "session expired"). */
  const signOut = (which: (connection: Connection) => boolean) => {
    const leaving = [...connections].flatMap(([id, one]) => (which(one) ? { id, reason: "Signed out" } : []));
    eject(leaving, ENGINE_CLOSE.sessionAbsolute, SOCKET_CLOSE.signedOut);
  };

  // Nach einem Neustart warten alle auf ihre Editoren, auch eine ganz gespeicherte: Endete sie gleich,
  // begänne die nächste an der neuen Version, und ihre Editoren müssten das Dokument neu öffnen
  // (editor-core collab.ts `restarted`). Was nicht ins Budget passte, bleibt bis zum Ende seiner Wartezeit.
  const loaded = journal.load(now(), idleMs);
  const state = { sessions, storedAt, leftSinceChange, ended, generations, awaiting };
  for (const fileId of restoreLoaded(loaded, state, hasVersion)) settle(fileId);
  for (const unloaded of loaded.unloaded) setTimer(() => journal.discard(unloaded), idleMs);

  return {
    /**
     * A new connection to a file. It first learns the version to open (our own `schreibzeug:session`
     * message, before anything sdkjs sees), then gets the license sdkjs waits for after connecting.
     * Returns its id, or null when the file does not exist.
     */
    open: async (
      fileId: string,
      user: HubUser,
      send: Send,
      close: Close = () => {},
    ): Promise<string | null> => {
      const allowed = await access(fileId, user.id);
      if (allowed === null) return null;
      const { version } = allowed;
      idle.stop(fileId);
      // A version stored from outside while a kept session waited (a restored version, an upload)
      // is newer than the session's changes: it wins, as it would have without the session.
      if (membersOf(fileId).length === 0 && storedAt.get(fileId) !== version) sessions.delete(fileId);
      // Another connection may have started the session while we looked the version up.
      const session = sessions.get(fileId) ?? startSession(fileId, version);
      sessions.set(fileId, session);
      const connectionId = crypto.randomUUID();
      connections.set(connectionId, { fileId, user, viewer: allowed.role === "view", send, close });
      send(sessionMessage(session));
      send(licenseMessage());
      return connectionId;
    },

    message: (connectionId: string, data: Incoming) => {
      const connection = connections.get(connectionId);
      if (!connection) return;
      if (connection.viewer && CHANGING.has(String(data.type))) return;
      apply(connection.fileId, connectionId, (session) =>
        receive(session, connectionId, withUser(data, connection), now()),
      );
      if (data.type === "saveChanges") joinWaits.extend(connection.fileId, connectionId);
    },

    /** The connection's socket closed. */
    close: leave,

    /**
     * Checks every open connection against the files again, after something may have changed who
     * may open what (a share, the trash, a move): whoever lost the file is sent away, whoever may
     * now only look too, for their engine to open it again as a viewer (DocsCoServer drops a
     * connection whose rights changed). Someone who may now edit stays a viewer until they reopen.
     */
    revalidate: async (): Promise<void> => {
      const leaving: Leaving[] = [];
      const checks = [...connections].map(async ([id, { fileId, user, viewer }]) => {
        const allowed = await access(fileId, user.id);
        if (allowed === null) leaving.push({ id, reason: "Access revoked" });
        else if (allowed.role === "view" && !viewer) leaving.push({ id, reason: "Access changed to view" });
      });
      // Erst alle prüfen, dann wegschicken: Die Reihenfolge zählt (`waitingFirst`).
      await Promise.allSettled(checks);
      eject(leaving, ENGINE_CLOSE.accessDeny, SOCKET_CLOSE.revoked);
      await Promise.all(checks);
    },

    /**
     * Die Datei gibt es nicht mehr (accounts/delete.ts): Ihre Sitzung endet sofort, auch mit
     * Änderungen, die keine Version hält. Wer noch verbunden ist, geht mit dem nächsten `revalidate`.
     */
    forget: (fileId: string) => {
      ended.delete(fileId);
      end(fileId);
    },

    /** A sign-in session ended (signed out, revoked): its connections are sent away. */
    closeSession: (sessionId: string) => signOut(({ user }) => user.session === sessionId),

    /** All of a user's sessions ended (Kontext's lockout, bearer.ts): their connections are sent away. */
    closeUser: (userId: string) => signOut(({ user }) => user.id === userId),

    /**
     * A save from a shared session starts (files-api SessionSaves): false when its copy is known
     * to be old. Until it is stored or abandoned, the file's session does not end.
     */
    begin: (fileId: string, save: SessionSave): boolean => {
      if (isOld(sessions.get(fileId), ended.get(fileId), awaiting.has(fileId), save)) return false;
      saving.set(fileId, (saving.get(fileId) ?? 0) + 1);
      return true;
    },

    /**
     * A save begun was stored as `version`, holding the first `index` changes of its session's log
     * (the save's SESSION_SAVE_HEADER); one from another session is a version from outside. Told by
     * the save itself, so it counts even when the client's connection dropped meanwhile. A session
     * nobody is in waits for the next person or close.
     */
    stored: (fileId: string, version: number, save: SessionSave) => {
      saveDone(fileId);
      if (!isFrom(sessions.get(fileId), save)) return;
      storedAt.set(fileId, version);
      apply(fileId, "", (session) => markSaved(session, save));
    },

    /** A save begun stored nothing (it failed). */
    abandon: (fileId: string) => saveDone(fileId),

    /**
     * The newest version the file's open session knows holds its document (`storedAt`, kept only
     * while it is open); undefined without one. Another version was stored from outside.
     */
    storedVersion: (fileId: string): number | undefined => storedAt.get(fileId),

    /** The session of a file, if one is open: for thinning (app.ts `baseVersion`), tests and diagnostics. */
    session: (fileId: string): Session | undefined => sessions.get(fileId),

    /** Which of the file's sessions in this process is open, if one is: 1 for the first. */
    generation: (fileId: string) => (sessions.has(fileId) ? generations.get(fileId) : undefined),
  };
};

export type Hub = ReturnType<typeof createHub>;
