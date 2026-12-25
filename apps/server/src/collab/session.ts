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
import { hasSwitched, knownLength, lateMessage, type Overdue, type Waiting, waitsFor } from "./joining";
import { dropMessage, ENGINE_CLOSE, withinLimits } from "./limits";
import { acquireLocks, EDITOR_TYPE, type Locks, locksForAuth, tryLocks } from "./locks";
import { cutLog, savedIndexOf, savedMessage } from "./saved-log";

/** Why an engine is sent away whose session's log is full (limits.ts). */
export const LOG_FULL = "Session log full. Save the document and open it again.";

/** Warum eine Engine gehen muss, die zu spät umstellt (joining.ts `lateMessage`). */
export const TOO_LATE = "Others went on editing before this editor could. Open the document again.";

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
  /** Which editor the session's document is in (locks.ts EDITOR_TYPE), from the `auth` of its editors. */
  editorType: number;
  participants: Participant[];
  /** Wer dazukommt, bevor der einzige Bearbeiter umgestellt hat (joining.ts), und auf wen er wartet. */
  waiting: Waiting<Participant>[];
  waitingFor: string | null;
  /** Wer noch nicht umgestellt hat, obwohl die anderen das Protokoll schon haben (joining.ts). */
  overdue: Overdue[];
  nextIndexUser: number;
  /** What a stored version holds of the log (saved-log.ts). */
  savedIndex: number;
  cuts: number;
  /**
   * The session ids this session gave out (sdkjs keeps the one from its `auth` answer and comes
   * back with it after a lost connection): a restore with another one belongs to an ended session.
   */
  issued: Issued[];
  /**
   * Nach einem Neustart, wenn eine Version das Protokoll ganz hielt: die Kennungen von vorher. Eine
   * Kopie, deren Editor seither nicht wieder beigetreten ist, gilt als alt (restart.ts `isOld`).
   */
  before?: ReadonlySet<string>;
};

export type Recipient = { to: "self" } | { to: "others" } | { to: "all" } | { to: "one"; id: string };
type Message = Record<string, unknown>;
export type Outgoing = Recipient & { message: Message };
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
  waiting: [],
  waitingFor: null,
  overdue: [],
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

const withoutId = ({ issued }: Session, id: string): Issued[] =>
  issued.filter(({ sessionId }) => sessionId !== id);

/** Whether the log holds changes no stored version has: the session must not end yet. */
export const hasUnsavedChanges = (session: Session): boolean => session.savedIndex < session.changes.length;

/** Our first message to a new connection: the version to open and the session's key. */
export const sessionMessage = ({ baseVersion, key }: Session): CollabMessage => ({
  type: "schreibzeug:session",
  baseVersion,
  key,
});

/**
 * A client stored the document as a new version holding the first `index` changes of the log (told
 * by its upload, hub.ts `stored`). The newest version is what is stored, so its index counts, also
 * when it is lower than an earlier one's: saves land in the order of their versions. A copy from
 * before the log was last cut holds changes that are gone.
 */
export const markSaved = (session: Session, save: Pick<SessionSave, "index" | "cuts">): Step => {
  const next = { ...session, savedIndex: savedIndexOf(session, save) };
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

/** Wer da ist, auch wer noch wartet: Sonst sähe der Erste ihn wieder gehen und stellte nicht um. */
const connectState = (session: Session, now: number, waitAuth = false): Record<string, unknown> => ({
  type: "connectState",
  participantsTimestamp: now,
  participants: [...session.participants, ...session.waiting.map(({ participant }) => participant)],
  waitAuth,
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
  const owed = session.overdue.find((late) => late.connectionId === issued.sessionId);
  const behind = owed !== undefined && knownLength(session.changes, owed, id) < session.changes.length;
  if (behind || (lastOther && seen !== lastOther.time)) {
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
  const editorType = lockingTypeOf(session, data);
  const locks = blocks.length ? tryLocks(session.locks, blocks, id, now, editorType) : session.locks;
  if (!locks) {
    return {
      session,
      out: [self({ type: "error", description: "Restore error. Locks not checked.", code: RESTORE_CODE })],
    };
  }
  const { waitingFor, overdue, changes } = session;
  const alone = !session.participants.some((p) => !p.view && p.id !== id) && session.waiting.length === 0;
  const switches = !participant.view && !alone;
  const awaited = waitingFor === issued.sessionId;
  const next: Session = {
    ...session,
    issued: issue(session, { sessionId: connectionId, account: idOriginal, indexUser }),
    locks,
    editorType,
    participants: [...session.participants.filter((p) => p.id !== id), participant],
    waitingFor: awaited ? connectionId : waitingFor,
    overdue: [
      ...overdue.filter((late) => late !== owed),
      ...(switches && !awaited ? [{ connectionId, from: owed?.from ?? changes.length }] : []),
    ],
  };
  // Stünden die anderen schon im `auth`, stellte die Engine um, ohne zu sagen, was sie noch zurücknimmt
  // (docscoapi.js _onAuthParticipantsChanged): Von ihnen erfährt sie mit dem `connectState` danach.
  const known = switches ? next.participants.filter((p) => p.view || p === participant) : next.participants;
  return {
    session: next,
    out: [
      self({
        type: "auth",
        result: 1,
        sessionId: connectionId,
        participants: known,
        locks: locksForAuth(next.locks, editorTypeOf(session, data)),
        indexUser,
        licenseType: 3,
        ...BUILD,
      }),
      ...(switches ? [self(connectState(next, now, true))] : []),
      others(connectState(next, now)),
      ...(blocks.length ? [others({ type: "getLock", locks: next.locks })] : []),
      self(savedMessage(next)),
    ],
  };
};

/**
 * Wer sich zum ersten Mal anmeldet, bekommt einen Platz mit eigenem Index. Bearbeitet schon jemand
 * allein, wartet er, bis dessen Engine umgestellt hat, wie bei DocsCoServer (`endAuth`); sonst kommt er
 * gleich hinein.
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
  const openCmd = data.openCmd as { url?: unknown } | undefined;
  const url = typeof openCmd?.url === "string" ? openCmd.url : null;
  const entry = { participant, url, editorType: editorTypeOf(session, data) };
  const next: Session = {
    ...session,
    nextIndexUser: indexUser + 1,
    editorType: lockingTypeOf(session, data),
  };
  const waitingFor = waitsFor(session, participant);
  if (waitingFor === null) {
    const seated = seat(next, [entry]);
    const out = catchUp(seated, entry, now).map(self);
    return { session: seated, out: [...out, others(connectState(seated, now)), self(savedMessage(seated))] };
  }
  const waiting = { ...next, waitingFor, waiting: [...next.waiting, entry] };
  // Nur der erste Wartende sagt `waitAuth: true`: Ein zweites beantwortet die Engine sofort und ohne
  // `deleteIndex`, auch wenn ihre erste Antwort noch aussteht (docscoapi.js _onStartCoAuthoring).
  const first = session.waitingFor === null;
  return { session: waiting, out: [self({ type: "waitAuth" }), others(connectState(waiting, now, first))] };
};

/** Macht aus allen in `entries` Teilnehmer, mit der Kennung, mit der sie wiederkommen können. */
const seat = (session: Session, entries: readonly Waiting<Participant>[]): Session =>
  entries.reduce(
    (seated, { participant }) => ({
      ...seated,
      issued: issue(seated, {
        sessionId: participant.connectionId,
        account: participant.idOriginal,
        indexUser: participant.indexUser,
      }),
      participants: [
        ...seated.participants.filter(({ connectionId }) => connectionId !== participant.connectionId),
        participant,
      ],
    }),
    session,
  );

/**
 * What a new participant needs to catch up, in DocsCoServer's order: the changes so far
 * (`authChanges`), the session (`auth`), and the file to open (`documentOpen`), whose URL is the one
 * the client put in its own open command, so each client opens the base version it converted itself.
 */
const catchUp = (
  session: Session,
  { participant, url, editorType }: Waiting<Participant>,
  now: number,
): Message[] => [
  { type: "authChanges", changes: session.changes },
  {
    type: "auth",
    result: 1,
    sessionId: participant.connectionId,
    sessionTimeConnect: now,
    participants: session.participants,
    locks: locksForAuth(session.locks, editorType),
    indexUser: participant.indexUser,
    licenseType: 3,
    ...BUILD,
  },
  ...(url === null
    ? []
    : [{ type: "documentOpen", data: { type: "open", status: "ok", data: { "Editor.bin": url } } }]),
];

/** Lässt alle hinein, die nicht mehr warten müssen; null, wenn es niemanden gibt. */
export const admitWaiting = (session: Session, now: number): Step | null => {
  if (session.waitingFor !== null || session.waiting.length === 0) return null;
  const next = seat({ ...session, waiting: [] }, session.waiting);
  const one = (id: string, message: Message): Outgoing => ({ to: "one", id, message });
  const welcome = session.waiting.flatMap((entry) =>
    [...catchUp(next, entry, now), savedMessage(next)].map((m) => one(entry.participant.connectionId, m)),
  );
  // Wer erst beim Warten dazukam (ein Betrachter), weiß von den Neuen noch nichts.
  const news = session.participants.map(({ connectionId }) => one(connectionId, connectState(next, now)));
  return { session: next, out: [...welcome, ...news] };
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
  const out: Outgoing[] = takenBack(session.changes.length, kept.changes.length);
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

/**
 * A connection is gone: its locks are freed, the others see it leave, and nobody waits for it. Wer dabei
 * noch nicht nachgeholt hat, was andere schrieben, kommt mit seiner Kopie nicht zurück.
 */
export const disconnect = (session: Session, connectionId: string, now: number): Step => {
  const participant = participantOf(session, connectionId);
  const waiting = session.waiting.filter((entry) => entry.participant.connectionId !== connectionId);
  if (!participant && waiting.length === session.waiting.length) return { session, out: [] };
  const { locks, released } = participant
    ? releaseLocksOf(session, participant.id, now)
    : { locks: session.locks, released: [] };
  const owed = session.overdue.find((late) => late.connectionId === connectionId);
  const behind = owed && knownLength(session.changes, owed, participant?.id) < session.changes.length;
  const next: Session = {
    ...session,
    locks,
    issued: behind ? withoutId(session, connectionId) : session.issued,
    participants: session.participants.filter((p) => p.connectionId !== connectionId),
    waiting,
    waitingFor: waiting.length === 0 || session.waitingFor === connectionId ? null : session.waitingFor,
    overdue: session.overdue.filter((late) => late !== owed),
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

/** Die Frist ist um (joining.ts): Wer wartet, kommt hinein, und die Antwort gilt von da an als verspätet. */
export const stopWaiting = (session: Session): Step => {
  const { waitingFor, overdue, changes } = session;
  if (waitingFor === null) return { session, out: [] };
  const already = overdue.some(({ connectionId }) => connectionId === waitingFor);
  const late = already ? overdue : [...overdue, { connectionId: waitingFor, from: changes.length }];
  return { session: { ...session, waitingFor: null, overdue: late }, out: [] };
};

/**
 * Schickt eine Engine weg, deren Kopie nicht mehr zu den anderen passt. Ihre Kennung verfällt: Nach dem
 * `drop` verbindet sie sich neu, bearbeitet aber nichts mehr (sdkjs common/apiBase.js
 * setViewModeDisconnect), und der Nächste wartete vergeblich auf sie.
 */
const sendAway = (session: Session, connectionId: string, now: number): Step => {
  const { session: left, out } = disconnect(session, connectionId, now);
  const issued = withoutId(left, connectionId);
  return { session: { ...left, issued }, out: [self(dropMessage(ENGINE_CLOSE.drop, TOO_LATE)), ...out] };
};

/** Was jemandem entgangen ist, der zu spät geantwortet hat: Änderungen, Sperren und wer da ist. */
const missed = (session: Session, { connectionId, from }: Overdue, now: number): Outgoing[] => {
  const own = participantOf(session, connectionId)?.id;
  const { changes, locks } = session;
  const added = changes.slice(from).filter(({ user }) => user !== own);
  const index = { changesIndex: changes.length, syncChangesIndex: changes.length };
  return [
    ...(added.length > 0
      ? [self({ type: "saveChanges", changes: added, ...index, endSaveChanges: true, locks: [] })]
      : []),
    self({ type: "getLock", locks }),
    self(connectState(session, now)),
    self(savedMessage(session)),
  ];
};

/** Eine Nachricht dessen, der noch nicht umgestellt hat (joining.ts `lateMessage`). */
const whenLate = (session: Session, late: Overdue, data: Incoming): Incoming | null => {
  const { changes } = session;
  return lateMessage(data, {
    known: knownLength(changes, late, participantOf(session, late.connectionId)?.id),
    length: changes.length,
    adds: data.type === "saveChanges" && parseChanges(data.changes).length > 0,
  });
};

/** Every message from a client; the first editor's answer ends the wait for it (joining.ts). */
export const receive = (session: Session, connectionId: string, sent: Incoming, now: number): Step => {
  const late = session.overdue.find((entry) => entry.connectionId === connectionId);
  const data = late ? whenLate(session, late, sent) : sent;
  if (data === null) return sendAway(session, connectionId, now);
  const step = answer(session, connectionId, data, now);
  if (!hasSwitched(sent)) return step;
  const { waitingFor, overdue } = step.session;
  const after: Session = {
    ...step.session,
    waitingFor: waitingFor === connectionId ? null : waitingFor,
    overdue: overdue.filter((entry) => entry !== late),
  };
  return { session: after, out: late ? [...step.out, ...missed(after, late, now)] : step.out };
};

/** By type; types the relay does not need are ignored. */
const answer = (session: Session, connectionId: string, data: Incoming, now: number): Step => {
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
