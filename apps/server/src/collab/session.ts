/**
 * One editing session per file: the participants, the change log on top of the version the
 * session started from, and the locks. Pure functions take the session and a message from one
 * connection and return the new session and the messages to send; hub.ts and routes.ts only
 * deliver them.
 *
 * The messages are the ones sdkjs speaks with the Document Server (sdkjs common/docscoapi.js
 * `_onServerMessage`, server DocService/sources/DocsCoServer.js); docs/collaboration.md lists them.
 */
import type { CollabMessage, SessionSave } from "@schreibzeug/files-api";
import { dropMessage, ENGINE_CLOSE, withinLimits } from "./limits";
import { acquireLocks, EDITOR_TYPE, type Locks, locksForAuth, tryLocks } from "./locks";
import { mediaAnswers } from "./media-rpc";
import { arrivedAt } from "./resend";
import {
  afterSave,
  answerSave,
  freeSaveLock,
  leaveSaveLock,
  NO_SAVE_LOCK,
  noteUnanswered,
  refuseSave,
  returnToSaveLock,
  type SaveLock,
  savesTooLate,
  takeSaveLock,
} from "./save-lock";
import { cutLog, savedIndexOf, savedMessage } from "./saved-log";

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

type Struck = Pick<StoredChange, "user" | "time">;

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
  /** Wer gerade Änderungen senden darf; nicht im Journal, nach einem Neustart hält sie niemand. */
  saveLock: SaveLock;
  /** Which editor the session's document is in (locks.ts EDITOR_TYPE), from the `auth` of its editors. */
  editorType: number;
  participants: Participant[];
  nextIndexUser: number;
  /** What a stored version holds of the log (saved-log.ts). */
  savedIndex: number;
  cuts: number;
  /**
   * The session ids this session gave out (sdkjs keeps the one from its `auth` answer and comes
   * back with it after a lost connection): a restore with another one belongs to an ended session.
   */
  issued: Issued[];
  /** Die früheste gestrichene Änderung und die früheste von jemand anderem (`restore`, `strike`). */
  struck?: ReadonlyArray<Struck>;
  /** Wer beim letzten Streichen zuschaute: Diese Engines nehmen es selbst zurück (`takenBack`). */
  tookBack?: readonly string[];
  /**
   * Nach einem Neustart, wenn eine Version das Protokoll ganz hielt: die Kennungen von vorher. Eine
   * Kopie, deren Editor seither nicht wieder beigetreten ist, gilt als alt (restart.ts `isOld`).
   */
  before?: ReadonlySet<string>;
};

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
  saveLock: NO_SAVE_LOCK,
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

/** Ein Speichern mit dem, was seine Kopie wirklich hat: bei einer abgelehnten Engine weniger (`refuseSave`). */
export const asHeld = <Save extends Pick<SessionSave, "index" | "member">>(
  { issued, saveLock }: Session,
  save: Save,
): Save => {
  const from = issued.find(({ sessionId }) => sessionId === save.member);
  const held = from && saveLock.refused[`${from.account}${from.indexUser}`];
  return held === undefined ? save : { ...save, index: Math.min(save.index, held) };
};

/**
 * A client stored the document as a new version holding the first `index` changes of the log (told
 * by its upload, hub.ts `stored`). The newest version is what is stored, so its index counts, also
 * when it is lower than an earlier one's: saves land in the order of their versions. A copy from
 * before the log was last cut holds changes that are gone.
 */
export const markSaved = (session: Session, save: Pick<SessionSave, "index" | "cuts" | "member">): Step => {
  const next = { ...session, savedIndex: savedIndexOf(session, asHeld(session, save)) };
  return { session: next, out: [{ to: "all", message: savedMessage(next) }] };
};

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

const editorTypeOf = (session: Session, data: Incoming): number =>
  typeof data.editorType === "number" ? data.editorType : session.editorType;

/**
 * The editor type that decides about locks. DocsCoServer keeps it per connection; one file is always
 * in one editor. A viewer's does not count: naming another editor, it would loosen the locks of
 * those who edit.
 */
const lockingTypeOf = (session: Session, data: Incoming): number =>
  isViewer(data) ? session.editorType : editorTypeOf(session, data);

/** DocsCoServer's code for a session that cannot be restored (Common/sources/constants.js RESTORE_CODE). */
export const RESTORE_CODE = 4004;

/** Die Antwort an eine Engine, deren Kopie eine fremde Änderung fehlt: Sie muss das Dokument neu öffnen. */
const MODIFIED = { type: "error", description: "Restore error. Document modified.", code: RESTORE_CODE };

/**
 * A client that lost its connection comes back with its old session id. That works only if this
 * session gave out that id: a session that started over (the server restarted, say) has none of
 * the changes the client's copy holds, and anyone joining it would open a different document.
 * And it works only if nobody else changed the document meanwhile: the last change by someone else must be the one the
 * client last saw (`lastOtherSaveTime`, exactly the time this relay sent: DocsCoServer compares whole seconds and
 * so lets in a copy that lacks a change of the same second), and the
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
  // Auch eine, deren Speichern schon abgelehnt wurde: Sie hat es vielleicht nicht mehr gehört.
  // Kennt sie eine fremde Änderung, die inzwischen gestrichen ist, steht die noch in ihrer Kopie.
  const holdsStruck =
    !session.tookBack?.includes(id) &&
    (session.struck ?? []).some(({ user, time }) => user !== id && seen >= time);
  const missed = lastOther ? seen !== lastOther.time : holdsStruck;
  if (missed || id in session.saveLock.refused) {
    return { session, out: [self(MODIFIED)] };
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
  const editorType = lockingTypeOf(session, data);
  const locks = blocks.length ? tryLocks(session.locks, blocks, id, now, editorType) : session.locks;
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
    saveLock: returnToSaveLock(session.saveLock, id, session.changes.length),
    editorType,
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
        locks: locksForAuth(next.locks, editorTypeOf(session, data)),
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
  const replaced = participantOf(session, connectionId);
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
    saveLock: replaced
      ? answerSave(leaveSaveLock(session.saveLock, replaced.id), replaced.id)
      : session.saveLock,
    editorType: lockingTypeOf(session, data),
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
      locks: locksForAuth(session.locks, editorTypeOf(session, data)),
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
 * Sagt den anderen, dass Änderungen vom Ende des Protokolls weg sind (ein Rückgängig), bevor neue
 * folgen. Die Engine eines Betrachters nimmt so viele zurück, wie sie mehr hat als `changesIndex`,
 * und zwar nach dem Anhängen der Änderungen derselben Nachricht (sdkjs common/docscoapi.js
 * `_updateChanges`, common/CollaborativeEditingBase.js `UndoGlobal`): Käme beides zusammen, wie bei
 * DocsCoServer `saveChanges`, verwürfe sie die neuen und behielte die alten. Wer bearbeitet, übergeht es.
 */
const takenBack = (before: number, after: number): Outgoing[] =>
  after < before
    ? [
        others({
          type: "saveChanges",
          changes: [],
          changesIndex: after,
          syncChangesIndex: after,
          endSaveChanges: true,
          locks: [],
        }),
      ]
    : [];

/**
 * Die Antwort auf Änderungen, die schon im Protokoll stehen (resend.ts): dieselbe wie beim ersten Mal,
 * nur bekommen die anderen sie nicht noch einmal; von freien Sperren erfahren alle (unten `saveChanges`).
 */
const acknowledgeResent = (
  session: Session,
  participant: Participant,
  data: Incoming,
  index: number,
  now: number,
): Step => {
  const syncChangesIndex = session.changes.length;
  if (!data.endSaveChanges)
    return { session, out: [self({ type: "savePartChanges", changesIndex: index, syncChangesIndex })] };
  const { locks, released } = data.releaseLocks
    ? releaseLocksOf(session, participant.id, now)
    : { locks: session.locks, released: [] };
  return {
    session: { ...session, locks },
    out: [
      ...(released.length ? [{ to: "all" as const, message: { type: "releaseLock", locks: released } }] : []),
      self({ type: "unSaveLock", index, time: now, syncChangesIndex }),
    ],
  };
};

const storedChanges = (session: Session, participant: Participant, data: Incoming, now: number) =>
  parseChanges(data.changes).map(
    (change): StoredChange => ({
      docid: session.fileId,
      change: JSON.stringify(change),
      time: now,
      user: participant.id,
      useridoriginal: participant.idOriginal,
    }),
  );

/**
 * Das Protokoll gekürzt (saved-log.ts `cutLog`); gemerkt wird, was davon zuerst kam. Zwei Einträge
 * reichen `restore` für jede Kennung: Ist der früheste ihr eigener, zählt der früheste von jemand anderem.
 */
const strike = (session: Session, deleteIndex: unknown): Session => {
  const cut = cutLog(session, deleteIndex);
  if (cut === session) return session;
  const dropped = session.changes.slice(cut.changes.length).map(({ user, time }): Struck => ({ user, time }));
  const byTime = [...(session.struck ?? []), ...dropped].sort((a, b) => a.time - b.time);
  const [first] = byTime;
  const other = byTime.find(({ user }) => user !== first?.user);
  const tookBack = session.participants.filter(({ view }) => view).map(({ id }) => id);
  return { ...cut, struck: byTime.filter((entry) => entry === first || entry === other), tookBack };
};

/** Ab wo ein Speichern das Protokoll kürzt; nur sein erster Teil tut es. */
const cutsAt = (data: Incoming): number =>
  data.startSaveChanges && typeof data.deleteIndex === "number" ? data.deleteIndex : -1;

/**
 * Changes from one client go to the end of the log and to everyone else (DocsCoServer
 * `saveChanges`). A save may come in parts; only the last (`endSaveChanges`) releases locks and
 * answers with `unSaveLock`, which tells the client its changes have their place in the log.
 */
export const saveChanges = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };

  const deleteIndex = cutsAt(data);
  const added = storedChanges(session, participant, data, now);
  const kept = strike(session, deleteIndex);
  const startIndex = kept.changes.length;
  const changes = [...kept.changes, ...added];
  // A log past its ceiling takes nothing more: the engine is sent away, keeps its copy to download,
  // and whoever opens the file next starts from the newest stored version.
  if (!withinLimits(changes)) return { session, out: [self(dropMessage(ENGINE_CLOSE.drop, LOG_FULL))] };
  const next = { ...kept, changes };
  const changesIndex = deleteIndex === -1 && data.startSaveChanges ? startIndex : -1;
  const cut = takenBack(session.changes.length, startIndex);

  if (!data.endSaveChanges) {
    return {
      session: next,
      out: [
        ...cut,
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
      ...cut,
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
      // DocsCoServer tells only the others. But a `getLock` answer sent before this save arrived names the
      // saver's lock again after its engine dropped it, and its next Enter there would be refused.
      ...(released.length ? [self({ type: "releaseLock", locks: released })] : []),
      self({ type: "unSaveLock", index: changesIndex, time: now, syncChangesIndex: changes.length }),
      ...cutMessages(session, next),
    ],
  };
};

/** Lehnt ab, was eine Engine auf einem alten Stand sendet: Sie muss das Dokument neu öffnen (save-lock.ts `refuseSave`). */
const refuse = (session: Session, user: string): Step => ({
  session: { ...session, saveLock: refuseSave(session.saveLock, user) },
  out: [self(MODIFIED)],
});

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
  const cut = strike(session, data.deleteIndex);
  const dropped = session.changes.slice(cut.changes.length);
  // Hat inzwischen jemand anderes gespeichert, bleibt es. Nahm sie dabei etwas zurück, fehlt ihrer Kopie,
  // worauf es aufbaut; sonst nannte sie nur das Ende ihrer eigenen Änderungen (GetDeleteIndex) und macht weiter.
  const overtaken = dropped.some(({ user }) => user !== participant.id);
  if (overtaken && dropped.some(({ user }) => user === participant.id))
    return refuse(session, participant.id);
  const kept = overtaken ? session : cut;
  const { locks, released } = data.releaseLocks
    ? releaseLocksOf(session, participant.id, now)
    : { locks: session.locks, released: [] };
  // Auch ihr selbst: Sonst nennt sie beim Fragen weiter die alte Länge (save-lock.ts `noteUnanswered`).
  const cutAway = takenBack(session.changes.length, kept.changes.length);
  const out: Outgoing[] = cutAway.map(({ message }) => ({ to: "all", message }));
  if (released.length) {
    out.push(
      self({ type: "releaseLock", locks: released }),
      others({ type: "releaseLock", locks: released }),
    );
  }
  if (data.isSave) out.push(self(SAVE_UNLOCKED));
  return { session: { ...kept, locks }, out: [...out, ...cutMessages(session, kept)] };
};

/** Ob die Engine jetzt senden darf (DocsCoServer isSaveLock): immer nur eine (save-lock.ts). */
const askToSave = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant) return { session, out: [] };
  const { id } = participant;
  const { length } = session.changes;
  const noted = noteUnanswered(session.saveLock, id, session.changes, data.syncChangesIndex);
  const saveLock = takeSaveLock(noted, id, length, now);
  return {
    session: { ...session, saveLock: saveLock ?? noted },
    out: [self({ type: "saveLock", saveLock: saveLock === null })],
  };
};

/** Die Engine speichert nicht mehr: Jemand anderes darf (save-lock.ts). */
export const giveUpSave = (session: Session, connectionId: string): Session => {
  const participant = participantOf(session, connectionId);
  return participant ? { ...session, saveLock: freeSaveLock(session.saveLock, participant.id) } : session;
};

/**
 * Was eine Engine noch einmal sendet und schon im Protokoll steht (resend.ts), wird nur bestätigt; null, wenn
 * es nie ankam. Das gilt vor jeder Ablehnung: Hat inzwischen jemand anderes gespeichert, dann hinter
 * diesen Änderungen, und die Engine übernimmt es danach wie sonst. Nur wenn Teile fehlen, muss sie neu
 * öffnen: Die anderen wenden alle erst mit dem letzten an (common/docscoapi.js `_onSaveChanges`).
 */
const acknowledged = (
  session: Session,
  participant: Participant,
  data: Incoming,
  now: number,
): Step | null => {
  const user = participant.id;
  const changes = storedChanges(session, participant, data, now);
  const deleteIndex = cutsAt(data);
  const at = arrivedAt(session.changes, {
    user,
    changes,
    deleteIndex: deleteIndex < 0 ? null : deleteIndex,
    unanswered: session.saveLock.unanswered.includes(user),
  });
  if (at === null) return null;
  const last = Boolean(data.endSaveChanges);
  if (!last && session.changes.length > at + changes.length) return refuse(session, user);
  // Kam danach Fremdes, zählt die Engine schon weiter: Mit dem alten Index kürzte ihr nächstes Speichern es weg.
  const newest = session.changes.length === at + changes.length;
  const index = deleteIndex < 0 && data.startSaveChanges && newest ? at : -1;
  const step = acknowledgeResent(session, participant, data, index, now);
  // Nach einem Teil fragt sie nicht noch einmal: Der nächste ist neu, auch wenn er unterwegs verloren geht.
  const noted = last ? session.saveLock : answerSave(session.saveLock, user);
  const saveLock = afterSave(noted, user, last, now);
  return { ...step, session: { ...step.session, saveLock } };
};

/**
 * `saveChanges` unter der Speichersperre. Kommt es zu spät, wird es abgelehnt, und die Engine muss das
 * Dokument neu öffnen: In ihrer Kopie stünden die Änderungen in anderer Reihenfolge als bei allen
 * anderen. Eines, das nichts ändert und nichts kürzt (`deleteIndex`, ein Rückgängig), gilt immer; so
 * meldet sich die Engine auch ungefragt, nachdem sie fremde Änderungen übernommen hat.
 *
 * Bekommt sie 60 s lang keine Antwort, sendet sie dasselbe ungefragt noch einmal (`reSave` 1, sdkjs
 * common/docscoapi.js `saveChanges`). Das Erste kam auf derselben Verbindung vorher an, die Antwort ist
 * unterwegs: Reißt die Verbindung dabei ab, verwirft die Engine diese Frist (`_onServerClose`).
 */
const saveInTurn = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  const participant = participantOf(session, connectionId);
  if (!participant || data.reSave === 1) return { session, out: [] };
  const again = data.reSave === 2 ? acknowledged(session, participant, data, now) : null;
  if (again) return again;
  const user = participant.id;
  const late = { log: session.changes, again: data.reSave === 2, now };
  const cuts = Boolean(data.startSaveChanges) && cutLog(session, data.deleteIndex) !== session;
  if ((cuts || parseChanges(data.changes).length > 0) && savesTooLate(session.saveLock, user, late))
    return refuse(session, user);
  const step = saveChanges(session, connectionId, data, now);
  // Ein volles Protokoll nimmt nichts an und lässt die Sitzung, wie sie war: Das Speichern ist zu Ende.
  const last = Boolean(data.endSaveChanges) || step.session === session;
  return {
    ...step,
    session: { ...step.session, saveLock: afterSave(answerSave(session.saveLock, user), user, last, now) },
  };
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
    saveLock: leaveSaveLock(session.saveLock, participant.id),
    participants: session.participants.filter((p) => p.connectionId !== connectionId),
  };
  const out: Outgoing[] = [others(connectState(next, now))];
  if (released.length) out.unshift(others({ type: "releaseLock", locks: released }));
  return { session: next, out };
};

/** Every message from a client, by type; types the relay does not need are ignored. */
export const receive = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
  switch (data.type) {
    case "auth":
      return authenticate(session, connectionId, data, now);
    case "getLock":
      return getLock(session, connectionId, data, now);
    case "saveChanges":
      return saveInTurn(session, connectionId, data, now);
    case "unLockDocument":
      return unlockDocument(
        data.isSave ? giveUpSave(session, connectionId) : session,
        connectionId,
        data,
        now,
      );
    case "cursor":
      return cursor(session, connectionId, data, now);
    case "isSaveLock":
      return askToSave(session, connectionId, data, now);
    case "unSaveLock":
      // Die Engine gibt ein Speichern auf; überall -1, wie DocsCoServer antwortet. Sie hört es auch, wenn
      // jemand anderes übernommen hat: Sonst fragte sie alle zehn Sekunden wieder.
      return { session: giveUpSave(session, connectionId), out: [self(SAVE_UNLOCKED)] };
    case "rpc":
      return { session, out: mediaAnswers(session.fileId, data).map(self) };
    case "close":
      // The engine is done for good and leaves its socket open (docscoapi.js `disconnect`): it takes no
      // further part (DocsCoServer closeDocument).
      return disconnect(session, connectionId, now);
    case "getMessages":
      return { session, out: [self({ type: "message" })] };
    default:
      // authChangesAck, clientLog, extendSession …: nothing to answer.
      return { session, out: [] };
  }
};
