/**
 * One editing session per file: the participants, the change log on top of the version the
 * session started from, and the locks. Pure functions take the session and a message from one
 * connection and return the new session and the messages to send; hub.ts and routes.ts only
 * deliver them.
 *
 * The messages are the ones sdkjs speaks with the Document Server (sdkjs common/docscoapi.js
 * `_onServerMessage`, server DocService/sources/DocsCoServer.js); docs/collaboration.md lists them.
 */
import type { CollabMessage } from "@schreibzeug/files-api";
import { dropMessage, ENGINE_CLOSE, withinLimits } from "./limits";
import { acquireLocks, EDITOR_TYPE, type Locks, locksForAuth, tryLocks } from "./locks";

/** Why an engine is sent away whose session's log is full (limits.ts). */
export const LOG_FULL = "Session log full. Save the document and open it again.";

export type Participant = {
  /** Our connection id; sdkjs sees it as the session id. */
  connectionId: string;
  /** sdkjs user id: the original id plus the index of this join (DocsCoServer `curUserId`). */
  id: string;
  idOriginal: string;
  username: string;
  indexUser: number;
  view: boolean;
};

/** One change as DocsCoServer stores and sends it. */
export type StoredChange = {
  docid: string;
  change: string;
  time: number;
  user: string;
  useridoriginal: string;
};

/**
 * A session id this session gave out, with whose it is and the index it came with: a client that
 * comes back with it gets that index again, and only the same account may come back with it.
 */
export type Issued = { sessionId: string; account: string; indexUser: number };

export type Session = {
  fileId: string;
  /** The file version every participant opens; the changes apply on top of it. */
  baseVersion: number;
  /**
   * Tells this session from another one at the same version (after a restart, say): editors save
   * with it (files-api SESSION_SAVE_HEADER), and only their saves count as the session's own.
   */
  key: string;
  changes: StoredChange[];
  locks: Locks;
  /** Which editor the session's document is in (locks.ts EDITOR_TYPE), from the first `auth`. */
  editorType: number;
  participants: Participant[];
  nextIndexUser: number;
  /**
   * How many changes of the log the newest stored version holds: the rest exists only in this
   * session. OUTDATED when that version holds changes the log no longer has.
   */
  savedIndex: number;
  /**
   * How often the log was cut (`cutLog`): a save made before a cut holds what is gone, which its
   * length cannot tell once new changes have taken the place. Not journaled: after a restart the
   * editors take over the new count with their restore.
   */
  cuts: number;
  /**
   * The session ids this session gave out (sdkjs keeps the one from its `auth` answer and comes
   * back with it after a lost connection): a restore with another one belongs to an ended session.
   */
  issued: Issued[];
};

/** `savedIndex` when the newest version holds changes the log no longer has: even an empty log is ahead. */
const OUTDATED = -1;

export type Recipient = { to: "self" } | { to: "others" } | { to: "all" };
export type Outgoing = Recipient & { message: Record<string, unknown> };
export type Step = { session: Session; out: Outgoing[] };

/** What a connection sent: sdkjs messages are objects with a `type`. */
export type Incoming = { type: string; [key: string]: unknown };

export const createSession = (fileId: string, baseVersion: number, key: string): Session => ({
  fileId,
  baseVersion,
  key,
  changes: [],
  locks: {},
  editorType: EDITOR_TYPE.document,
  participants: [],
  nextIndexUser: 1,
  savedIndex: 0,
  cuts: 0,
  issued: [],
});

/** Records a session id given out; an id is given out once, a repeated `auth` replaces it. */
const issue = (session: Session, entry: Issued): Issued[] => [
  ...session.issued.filter((issued) => issued.sessionId !== entry.sessionId),
  entry,
];

/** Whether the log holds changes no stored version has: the session must not end yet. */
export const hasUnsavedChanges = (session: Session): boolean => session.savedIndex < session.changes.length;

/** Our first message to a new connection: the version to open and the session's key. */
export const sessionMessage = ({ baseVersion, key }: Session): CollabMessage => ({
  type: "schreibzeug:session",
  baseVersion,
  key,
});

/**
 * Our message telling everyone how much of the log is stored in a version; once the log was cut,
 * also its length, which the engine's messages do not always tell (`unlockDocument`, a lost
 * connection).
 */
const savedMessage = ({ savedIndex, changes, cuts }: Session): CollabMessage => ({
  type: "schreibzeug:saved",
  index: savedIndex,
  ...(cuts > 0 ? { length: changes.length, cuts } : {}),
});

/**
 * A client stored the document as a new version holding the first `index` changes of the log (told
 * by its upload, hub.ts `stored`). The newest version is what is stored, so its index counts, also
 * when it is lower than an earlier one's: saves land in the order of their versions. A copy from
 * before the log was last cut holds changes that are gone.
 */
export const markSaved = (session: Session, { index, cuts = 0 }: { index: number; cuts?: number }): Step => {
  const savedIndex = cuts === session.cuts ? Math.min(index, session.changes.length) : OUTDATED;
  const next = { ...session, savedIndex };
  return { session: next, out: [{ to: "all", message: savedMessage(next) }] };
};

/**
 * The log without its changes from `deleteIndex` on. Engines send that for changes they take back
 * with an undo, and for some they send again after a reconnect (sdkjs word/Editor/
 * CollaborativeEditing.js Send_Changes); with most changes it is the log's length and cuts nothing.
 * A stored version that holds one of the changes cut is outdated.
 */
const cutLog = (session: Session, deleteIndex: unknown): Session =>
  typeof deleteIndex === "number" && deleteIndex >= 0 && deleteIndex < session.changes.length
    ? {
        ...session,
        changes: session.changes.slice(0, deleteIndex),
        cuts: session.cuts + 1,
        savedIndex: deleteIndex < session.savedIndex ? OUTDATED : session.savedIndex,
      }
    : session;

/** Tells everyone when a step has cut the log: their editors count along and save. */
const cutMessages = (before: Session, after: Session): Outgoing[] =>
  after.cuts === before.cuts ? [] : [{ to: "all", message: savedMessage(after) }];

const self = (message: Record<string, unknown>): Outgoing => ({ to: "self", message });
const others = (message: Record<string, unknown>): Outgoing => ({ to: "others", message });

/** Version and license the client checks; values as CryptPad's mock server sends them. */
const BUILD = { buildVersion: "9.3.4", buildNumber: 1 };

/**
 * The license sdkjs waits for after connecting (DocsCoServer sends it on connect). Type 3 is a
 * valid license, rights 1 editing (common/commonDefines.js c_oLicenseResult, c_oRights).
 */
export const licenseMessage = (): Record<string, unknown> => ({
  type: "license",
  license: { type: 3, mode: 0, rights: 1, light: false, ...BUILD },
});

const participantOf = (session: Session, connectionId: string) =>
  session.participants.find((participant) => participant.connectionId === connectionId);

const connectState = (session: Session, now: number): Record<string, unknown> => ({
  type: "connectState",
  participantsTimestamp: now,
  participants: session.participants,
  waitAuth: false,
});

type AuthUser = { id?: unknown; username?: unknown };

/** The user as sdkjs announces it in `auth` (docscoapi.js getAuthCommand: user.asc_getId(), …). */
const readUser = (data: Incoming): { idOriginal: string; username: string } => {
  const user = (data.user ?? {}) as AuthUser;
  return {
    idOriginal: typeof user.id === "string" && user.id ? user.id : "anonymous",
    username: typeof user.username === "string" && user.username ? user.username : "Unbekannt",
  };
};

const isViewer = (data: Incoming): boolean => data.mode === "view";

/** DocsCoServer's code for a session that cannot be restored (Common/sources/constants.js RESTORE_CODE). */
export const RESTORE_CODE = 4004;

/**
 * A client that lost its connection comes back with its old session id. That works only if this
 * session gave out that id: a session that started over (the server restarted, say) has none of
 * the changes the client's copy holds, and anyone joining it would open a different document.
 * And it works only if nobody else changed the document meanwhile: the last change by someone else must be the one the
 * client last saw (`lastOtherSaveTime`, compared in whole seconds like DocsCoServer), and the
 * blocks it held may be taken again. Then it keeps its user id and its locks; otherwise it gets an
 * error and has to open the document again (DocsCoServer.js auth, "Restore error. …").
 */
const restore = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const { idOriginal, username } = readUser(data);
  // The index is the one given out with the id, never the client's: sdkjs prefixes every object
  // id with it (common/editorscommon.js CIdCounter), so two people sharing one would collide. Only
  // the account it was given to gets it back (the hub sets the user id, hub.ts withUser).
  const issued = session.issued.find((entry) => entry.sessionId === String(data.sessionId));
  if (!issued || issued.account !== idOriginal) {
    return {
      session,
      out: [self({ type: "error", description: "Restore error. Session ended.", code: RESTORE_CODE })],
    };
  }
  const { indexUser } = issued;
  const id = `${idOriginal}${indexUser}`;
  const lastOther = [...session.changes].reverse().find((change) => change.user !== id);
  const seen = typeof data.lastOtherSaveTime === "number" ? data.lastOtherSaveTime : 0;
  if (lastOther && Math.trunc((seen - lastOther.time) / 1000) !== 0) {
    return {
      session,
      out: [self({ type: "error", description: "Restore error. Document modified.", code: RESTORE_CODE })],
    };
  }
  const participant: Participant = {
    connectionId,
    id,
    idOriginal,
    username,
    indexUser,
    view: isViewer(data),
  };
  // The blocks it held go through the same check as a getLock (DocsCoServer getLock with
  // bIsRestore): someone else's lock stays theirs, and a refused one ends the restore. A viewer
  // takes no locks, so its blocks are ignored (DocsCoServer checks them only if !conn.user.view).
  const blocks = Array.isArray(data.block) && !isViewer(data) ? data.block : [];
  const locks = blocks.length ? tryLocks(session.locks, blocks, id, now, session.editorType) : session.locks;
  if (!locks) {
    return {
      session,
      out: [self({ type: "error", description: "Restore error. Locks not checked.", code: RESTORE_CODE })],
    };
  }
  const next: Session = {
    ...session,
    issued: issue(session, { sessionId: connectionId, account: idOriginal, indexUser }),
    locks,
    participants: [...session.participants.filter((p) => p.id !== id), participant],
  };
  return {
    session: next,
    out: [
      self({
        type: "auth",
        result: 1,
        sessionId: connectionId,
        participants: next.participants,
        locks: locksForAuth(next.locks, next.editorType),
        indexUser,
        licenseType: 3,
        ...BUILD,
      }),
      others(connectState(next, now)),
      ...(blocks.length ? [others({ type: "getLock", locks: next.locks })] : []),
      self(savedMessage(next)),
    ],
  };
};

/**
 * A connection authenticates: it becomes a participant and gets everything it needs to catch up,
 * in DocsCoServer's order: the changes so far (`authChanges`), the session (`auth`), and the file
 * to open (`documentOpen`), whose URL is the one the client put in its own open command, so each
 * client opens the base version it converted itself.
 */
export const authenticate = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  if (typeof data.sessionId === "string" && data.sessionId) return restore(session, connectionId, data, now);
  const { idOriginal, username } = readUser(data);
  const indexUser = session.nextIndexUser;
  const participant: Participant = {
    connectionId,
    id: `${idOriginal}${indexUser}`,
    idOriginal,
    username,
    indexUser,
    view: isViewer(data),
  };
  const next: Session = {
    ...session,
    nextIndexUser: indexUser + 1,
    issued: issue(session, { sessionId: connectionId, account: idOriginal, indexUser }),
    participants: [...session.participants.filter((p) => p.connectionId !== connectionId), participant],
    // DocsCoServer keeps the editor type per connection; one file is always in one editor.
    editorType: typeof data.editorType === "number" ? data.editorType : session.editorType,
  };
  const openCmd = data.openCmd as { url?: unknown } | undefined;
  const out: Outgoing[] = [
    self({ type: "authChanges", changes: session.changes }),
    self({
      type: "auth",
      result: 1,
      sessionId: connectionId,
      sessionTimeConnect: now,
      participants: next.participants,
      locks: locksForAuth(session.locks, next.editorType),
      indexUser,
      licenseType: 3,
      ...BUILD,
    }),
    others(connectState(next, now)),
    self(savedMessage(next)),
  ];
  if (openCmd && typeof openCmd.url === "string") {
    out.splice(
      2,
      0,
      self({
        type: "documentOpen",
        data: { type: "open", status: "ok", data: { "Editor.bin": openCmd.url } },
      }),
    );
  }
  return { session: next, out };
};

/** Blocks a client asks to edit; whether it gets them depends on the editor (locks.ts). */
export const getLock = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };
  const blocks = Array.isArray(data.block) && !isViewer(data) ? data.block : [];
  const locks = acquireLocks(session.locks, blocks, participant.id, now, session.editorType);
  return { session: { ...session, locks }, out: [{ to: "all", message: { type: "getLock", locks } }] };
};

const releaseLocksOf = (session: Session, userId: string, now: number) => {
  const released = Object.values(session.locks)
    .filter((lock) => lock.user === userId)
    .map((lock) => ({ block: lock.block, user: lock.user, time: now, changes: null }));
  const locks = Object.fromEntries(Object.entries(session.locks).filter(([, lock]) => lock.user !== userId));
  return { locks, released };
};

const parseChanges = (changes: unknown): unknown[] => {
  if (Array.isArray(changes)) return changes;
  if (typeof changes !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(changes);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/**
 * Changes from one client go to the end of the log and to everyone else (DocsCoServer
 * `saveChanges`). A save may come in parts; only the last (`endSaveChanges`) releases locks and
 * answers with `unSaveLock`, which tells the client its changes have their place in the log.
 */
export const saveChanges = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };

  const deleteIndex = data.startSaveChanges && typeof data.deleteIndex === "number" ? data.deleteIndex : -1;
  const kept = cutLog(session, deleteIndex);
  const startIndex = kept.changes.length;
  const added: StoredChange[] = parseChanges(data.changes).map((change) => ({
    docid: session.fileId,
    change: JSON.stringify(change),
    time: now,
    user: participant.id,
    useridoriginal: participant.idOriginal,
  }));
  const changes = [...kept.changes, ...added];
  // A log past its ceiling takes nothing more: the engine is sent away, keeps its copy to download,
  // and whoever opens the file next starts from the newest stored version.
  if (!withinLimits(changes)) return { session, out: [self(dropMessage(ENGINE_CLOSE.drop, LOG_FULL))] };
  const next = { ...kept, changes };
  const changesIndex = deleteIndex === -1 && data.startSaveChanges ? startIndex : -1;

  if (!data.endSaveChanges) {
    return {
      session: next,
      out: [
        others({
          type: "saveChanges",
          changes: added,
          changesIndex: changes.length,
          syncChangesIndex: changes.length,
          endSaveChanges: false,
          locks: [],
        }),
        self({ type: "savePartChanges", changesIndex, syncChangesIndex: changes.length }),
        ...cutMessages(session, next),
      ],
    };
  }

  const { locks, released } = data.releaseLocks
    ? releaseLocksOf(session, participant.id, now)
    : { locks: session.locks, released: [] };
  return {
    session: { ...next, locks },
    out: [
      others({
        type: "saveChanges",
        changes: added,
        changesIndex: changes.length,
        syncChangesIndex: changes.length,
        endSaveChanges: true,
        locks: released,
        // Spreadsheets send how rows and columns moved, for the others to follow (DocsCoServer saveChanges).
        excelAdditionalInfo: data.excelAdditionalInfo,
      }),
      self({ type: "unSaveLock", index: changesIndex, time: now, syncChangesIndex: changes.length }),
      ...cutMessages(session, next),
    ],
  };
};

/** The answer to a save that ended without changes: the client may send again (DocsCoServer unSaveLock). */
const SAVE_UNLOCKED = { type: "unSaveLock", index: -1, time: -1, syncChangesIndex: -1 };

/**
 * The client is done with a step (DocsCoServer `unLockDocument`, checkEndAuthLock): it may take back
 * changes from `deleteIndex` on (an undo not sent yet when someone else joins, common/apiBase.js
 * _unlockDocument), give back its locks, and end a save that had nothing to send, which it waits for
 * before sending anything else.
 */
export const unlockDocument = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };
  const kept = cutLog(session, data.deleteIndex);
  const { locks, released } = data.releaseLocks
    ? releaseLocksOf(session, participant.id, now)
    : { locks: session.locks, released: [] };
  const out: Outgoing[] = [];
  if (released.length) {
    out.push(
      self({ type: "releaseLock", locks: released }),
      others({ type: "releaseLock", locks: released }),
    );
  }
  if (data.isSave) out.push(self(SAVE_UNLOCKED));
  return { session: { ...kept, locks }, out: [...out, ...cutMessages(session, kept)] };
};

/** Where someone's cursor is, for everyone else (DocsCoServer `sendDataCursor`). */
export const cursor = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };
  return {
    session,
    out: [
      others({
        type: "cursor",
        messages: [
          { cursor: data.cursor, time: now, user: participant.id, useridoriginal: participant.idOriginal },
        ],
      }),
    ],
  };
};

/** A connection is gone: its locks are freed and the others see it leave. */
export const disconnect = (session: Session, connectionId: string, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };
  const { locks, released } = releaseLocksOf(session, participant.id, now);
  const next = {
    ...session,
    locks,
    participants: session.participants.filter((p) => p.connectionId !== connectionId),
  };
  const out: Outgoing[] = [others(connectState(next, now))];
  if (released.length) out.unshift(others({ type: "releaseLock", locks: released }));
  return { session: next, out };
};

const MEDIA_PREFIX = "media/";

/**
 * Where an engine loads an image that reached it by name inside someone's change
 * (common/CollaborativeEditingBase.js SendImagesUrlsFromChanges: an rpc of type "pathurls" with
 * "media/<name>" paths). The Document Server answers with signed storage URLs
 * (DocsCoServer.js startRPC, canvasservice.js commandPathUrls); here the image route of the file
 * serves them (apps/server src/files/routes.ts), relative to the engine's own origin.
 */
export const answerRpc = (session: Session, data: Incoming): Step => {
  const request = data.data as { type?: unknown; data?: unknown } | undefined;
  if (request?.type !== "pathurls" || !Array.isArray(request.data)) return { session, out: [] };
  const urls = request.data.map((path) =>
    typeof path === "string" && path.startsWith(MEDIA_PREFIX)
      ? `/api/files/${session.fileId}/media/${encodeURIComponent(path.slice(MEDIA_PREFIX.length))}`
      : "",
  );
  const answer = { type: "pathurls", status: "ok", data: urls };
  return { session, out: [self({ type: "rpc", responseKey: data.responseKey, data: answer })] };
};

/** Every message from a client, by type; types the relay does not need are ignored. */
export const receive = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  switch (data.type) {
    case "auth":
      return authenticate(session, connectionId, data, now);
    case "getLock":
      return getLock(session, connectionId, data, now);
    case "saveChanges":
      return saveChanges(session, connectionId, data, now);
    case "unLockDocument":
      return unlockDocument(session, connectionId, data, now);
    case "cursor":
      return cursor(session, connectionId, data, now);
    case "isSaveLock":
      // One relay process orders all saves, so nobody has to wait for another's save.
      return { session, out: [self({ type: "saveLock", saveLock: false })] };
    case "unSaveLock":
      // A client giving up a save without changes; -1 everywhere, as DocsCoServer answers.
      return { session, out: [self(SAVE_UNLOCKED)] };
    case "rpc":
      return answerRpc(session, data);
    case "getMessages":
      return { session, out: [self({ type: "message" })] };
    default:
      // authChangesAck, clientLog, extendSession, close …: nothing to answer.
      return { session, out: [] };
  }
};
