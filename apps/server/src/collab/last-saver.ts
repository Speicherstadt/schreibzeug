/**
 * Wer die neueste Version einer Datei gespeichert hat. Reißt die Verbindung ab, bevor die Engine Getipptes
 * gesendet hat, endet die Sitzung ganz gespeichert, und nur die Kopie im Tab hält den Rest (#595). Hat ihr
 * Editor auch die neueste Version gespeichert, enthält seine spätere Kopie alles aus ihr: Sie verdrängt
 * niemandes Text. Von jemand anderem weiß das Relay das nicht, denn eine Version kann auch halten, was
 * nie gesendet wurde. Nur im Speicher: Nach einem Neustart gilt eine solche Kopie als alt.
 */
import type { SessionSave } from "@schreibzeug/files-api";
import type { Session } from "./session";

export type LastSaver = {
  version: number;
  baseVersion: number;
  key: string | undefined;
  /** Wie viele Änderungen der Sitzung sie hält (SessionSave `index`). */
  index: number;
  /** Wie oft das Protokoll da schon gekürzt war (SessionSave `cuts`). */
  cuts: number | undefined;
  /** Sein Konto und die Kennungen, unter denen er in der Sitzung war (session.ts `issued`). */
  account: string | undefined;
  ids: readonly string[];
  /**
   * Ob nur noch er auf sie folgen darf: Die Sitzung endete, als diese Version ihr ganzes Protokoll hielt, oder sie
   * kam erst danach und kann halten, was nie gesendet wurde.
   */
  isWhole: boolean;
  /**
   * Die Kennungen, deren Speichern in der Sitzung abgelehnt wurde (save-lock.ts `refused`), sobald sie zu Ende ist:
   * Ihre Kopien zählen Änderungen mit, die sie nicht haben.
   */
  refused: readonly string[];
};

const isFromSessionOf = (saver: LastSaver, { baseVersion, key }: Pick<SessionSave, "baseVersion" | "key">) =>
  saver.baseVersion === baseVersion && saver.key === key;

/**
 * Ob die Kopie von ihm ist und auf seiner Version beruht. Hielt die das ganze Protokoll, hält die Kopie genau so
 * viele Änderungen: Eine mehr hat seither jemand zurückgenommen (restart.ts `endedOf`).
 */
export const isSaver = (saver: LastSaver, save: SessionSave): boolean =>
  isFromSessionOf(saver, save) &&
  save.member !== undefined &&
  save.account === saver.account &&
  saver.ids.includes(save.member) &&
  (!saver.isWhole || save.index === saver.index);

/** Ob die Kopie weniger vom Protokoll hält als die Version; nach einer Kürzung sagt die Länge darüber nichts. */
const holdsLess = (save: SessionSave, { index, cuts }: LastSaver): boolean =>
  save.cuts === undefined || cuts === undefined || save.cuts === cuts ? save.index < index : save.cuts < cuts;

/**
 * Ob die Kopie älter ist als die neueste Version, wenn die Datei gerade niemand offen hat: Die kam aus einer
 * anderen Sitzung oder von außen und nach der Version, an der ihre begann, oder aus derselben, und die Kopie hält
 * weniger davon oder kommt nicht von dem, der allein noch folgen darf (`isWhole`).
 */
export const isBehind = (saver: LastSaver, save: SessionSave): boolean => {
  if (!isFromSessionOf(saver, save)) return saver.version > save.baseVersion;
  if (saver.isWhole) return !isSaver(saver, save);
  return holdsLess(save, saver) || (save.member !== undefined && saver.refused.includes(save.member));
};

/** Eine Verbindung zur Datei (hub.ts). */
export type Member = { viewer: boolean; user: { id: string } };

/**
 * Ob in der Sitzung, die auf seine folgt, noch niemand etwas geändert hat, und außer ihm niemand, der
 * bearbeiten darf, die Datei offen hat oder gerade lädt: Dessen nächstes Speichern verdrängte die Kopie.
 */
export const isAlone = (
  open: Session | undefined,
  members: Array<[id: string, member: Member]>,
  { account }: LastSaver,
): boolean => {
  const joined = new Set(open?.participants.map(({ connectionId }) => connectionId));
  const isOther = ([id, { viewer, user }]: [string, Member]) =>
    !viewer && (joined.has(id) || user.id !== account);
  return !open?.changes.length && !members.some(isOther);
};

/** `keepsVersions`: hub.ts `HubDeps` */
export const createLastSavers = (keepsVersions: boolean) => {
  const savers = new Map<string, LastSaver>();
  return {
    /** Ob die Kopie auf seine Version folgen darf, obwohl ihre Sitzung zu Ende ist. */
    mayFollow: (saver: LastSaver, save: SessionSave): boolean => keepsVersions && isSaver(saver, save),
    /** Wer `newest` gespeichert hat; niemand, wenn sie von außen kam oder von vor einem Neustart ist. */
    of: (fileId: string, newest: number | undefined): LastSaver | undefined => {
      const saver = savers.get(fileId);
      return saver?.version === newest ? saver : undefined;
    },
    /** `isOver`: Seine Sitzung war da schon zu Ende. */
    stored: (fileId: string, version: number, save: SessionSave, isOver: boolean): void => {
      const { baseVersion, key, index, cuts, member, account } = save;
      const before = savers.get(fileId);
      const ids = before && isSaver(before, save) ? before.ids : member === undefined ? [] : [member];
      savers.set(fileId, {
        version,
        baseVersion,
        key,
        index,
        cuts,
        account,
        ids,
        isWhole: isOver,
        refused: [],
      });
    },
    /** `version` kam nicht aus einer Sitzung: Keine Kopie aus einer, die davor begann, folgt auf sie. */
    outside: (fileId: string, version: number): void =>
      void savers.set(fileId, {
        version,
        baseVersion: version,
        key: undefined,
        index: 0,
        cuts: undefined,
        account: undefined,
        ids: [],
        isWhole: true,
        refused: [],
      }),
    /** Die Sitzung endet: Seine übrigen Kennungen (nach einem Abriss bekommt er eine neue) gelten auch. */
    ended: (fileId: string, session: Session | undefined, isWhole: boolean): void => {
      const saver = savers.get(fileId);
      if (!session || !saver || !isFromSessionOf(saver, session)) return;
      const his = session.issued.filter(({ sessionId }) => saver.ids.includes(sessionId));
      const again = session.issued.filter(({ indexUser }) =>
        his.some((entry) => entry.indexUser === indexUser),
      );
      const ids = [...new Set([...saver.ids, ...again.map(({ sessionId }) => sessionId)])];
      const refused = session.issued
        .filter(({ account, indexUser }) => `${account}${indexUser}` in session.saveLock.refused)
        .map(({ sessionId }) => sessionId);
      savers.set(fileId, { ...saver, ids, isWhole, refused });
    },
    forget: (fileId: string): void => void savers.delete(fileId),
  };
};

export type LastSavers = ReturnType<typeof createLastSavers>;
