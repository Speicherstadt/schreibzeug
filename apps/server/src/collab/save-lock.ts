/**
 * Die Speichersperre einer Sitzung: Es speichert immer nur eine Person, wie bei DocsCoServer
 * (`isSaveLock`, `lockSave`, `unlockSave`). Vor jedem Senden fragt die Engine; nach dem Ja übernimmt sie
 * erst die fremden Änderungen und sendet dann ihre eigenen (sdkjs common/apiBase.js `_onSaveCallback`).
 * Dürften zwei zugleich, beruhten beide auf demselben alten Stand, und jede Kopie wendete die
 * Änderungen in anderer Reihenfolge an (#380). Nach einem Nein fragt sie von selbst wieder.
 */

/** So lange hält eine Person die Sperre höchstens, von jedem Teil an (server default.json `expire.saveLock`). */
export const SAVE_LOCK_MS = 60_000;

export type SaveLock = {
  /** Wer gerade speichert; nach `until` darf jemand anderes übernehmen. */
  held?: { user: string; until: number };
  /**
   * Wessen nächstes Speichern auf einem alten Stand beruhen kann, und wie lang das Protokoll da war:
   * wen jemand nach Ablauf der Zeit ablöste, und wer nach einer Unterbrechung zurückkam.
   */
  behind: Readonly<Record<string, number>>;
  /** Wessen Speichern abgelehnt wurde, und wie viel vom Protokoll die Kopie hat (`refuseSave`). */
  refused: Readonly<Record<string, number>>;
};

export const NO_SAVE_LOCK: SaveLock = { behind: {}, refused: {} };

type Log = ReadonlyArray<{ user: string }>;

const without = (behind: SaveLock["behind"], user: string) =>
  user in behind ? Object.fromEntries(Object.entries(behind).filter(([id]) => id !== user)) : behind;

const heldByOther = ({ held }: SaveLock, user: string, now: number): boolean =>
  held !== undefined && held.user !== user && now < held.until;

/** Die Sperre für `user`, oder null, solange jemand anderes sie hält. */
export const takeSaveLock = (lock: SaveLock, user: string, length: number, now: number): SaveLock | null => {
  if (heldByOther(lock, user, now)) return null;
  const { held, behind } = lock;
  const overtaken = held && held.user !== user ? { ...behind, [held.user]: length } : behind;
  return { ...lock, held: { user, until: now + SAVE_LOCK_MS }, behind: overtaken };
};

/** `user` hält die Sperre nicht mehr; die von jemand anderem bleibt. */
export const freeSaveLock = (lock: SaveLock, user: string): SaveLock =>
  lock.held?.user === user ? { behind: lock.behind, refused: lock.refused } : lock;

/** `user` nimmt nicht mehr teil; wer zurückkommt, wird neu gemerkt (`returnToSaveLock`). */
export const leaveSaveLock = (lock: SaveLock, user: string): SaveLock => {
  const free = freeSaveLock(lock, user);
  return { ...free, behind: without(free.behind, user) };
};

/**
 * Das Speichern von `user` wird abgelehnt. Was andere seit `behind` geschrieben haben, kam bei der
 * Engine an, und ihr Editor zählt es mit, übernommen hat sie es aber nicht und tut es nie mehr (sdkjs
 * common/docscoapi.js `_onDrop`): Ihre Kopie hat nur, was bis dahin im Protokoll stand, oder `held`.
 */
export const refuseSave = (lock: SaveLock, user: string, held = lock.behind[user] ?? 0): SaveLock => ({
  ...freeSaveLock(lock, user),
  refused: { ...lock.refused, [user]: held },
});

/** Nach einem Teil eines Speicherns: Mit dem letzten ist die Sperre frei, sonst läuft die Zeit neu. */
export const afterSave = (lock: SaveLock, user: string, last: boolean, now: number): SaveLock => {
  if (lock.held?.user !== user) return lock;
  if (last) return leaveSaveLock(lock, user);
  return { ...lock, held: { user, until: now + SAVE_LOCK_MS } };
};

/**
 * `user` kommt nach einer Unterbrechung zurück und fragt neu. War die Engine beim Speichern, sendet sie
 * nach dem Ja dieselben Änderungen noch einmal, ohne fremde zu übernehmen (common/docscoapi.js
 * `_reSaveChanges`): Sie gelten für das Protokoll von jetzt. Manchmal stimmt das nicht, und es bleibt
 * unbemerkt wie ohne Sperre (docs/collaboration.md, „One saves at a time“, nennt die Fälle).
 */
export const returnToSaveLock = (lock: SaveLock, user: string, length: number): SaveLock => {
  const free = freeSaveLock(lock, user);
  return { ...free, behind: { ...free.behind, [user]: length } };
};

/**
 * Ob ein Speichern zu spät kommt: Jemand anderes speichert gerade, oder hat gespeichert, seit `user`
 * abgelöst wurde oder zurückkam. Wer seither gefragt hat, kennt die fremden Änderungen, außer die
 * Engine sendet Altes noch einmal (`again`).
 */
export const savesTooLate = (
  lock: SaveLock,
  user: string,
  { log, again, now }: { log: Log; again: boolean; now: number },
): boolean => {
  if (heldByOther(lock, user, now)) return true;
  const since = lock.behind[user];
  if (since === undefined || (lock.held?.user === user && !again)) return false;
  return log.slice(since).some((change) => change.user !== user);
};
