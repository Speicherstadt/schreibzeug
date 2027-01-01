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
  /** Sein Konto und die Kennungen, unter denen er in der Sitzung war (session.ts `issued`). */
  account?: string;
  ids: readonly string[];
  /** Ob die Sitzung endete, als diese Version ihr ganzes Protokoll hielt. */
  isWhole: boolean;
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
  saver.ids.includes(save.member) &&
  (!saver.isWhole || save.index === saver.index);

/**
 * Ob die Kopie älter ist als die neueste Version, wenn die Datei gerade niemand offen hat: Die kam aus einer
 * anderen Sitzung und nach der Version, an der ihre begann, oder jemand anderes hielt damit das ganze Protokoll.
 */
export const isBehind = (saver: LastSaver, save: SessionSave): boolean =>
  isFromSessionOf(saver, save) ? saver.isWhole && !isSaver(saver, save) : saver.version > save.baseVersion;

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

export const createLastSavers = () => {
  const savers = new Map<string, LastSaver>();
  return {
    /** Wer `newest` gespeichert hat; niemand, wenn sie von außen kam oder von vor einem Neustart ist. */
    of: (fileId: string, newest: number | undefined): LastSaver | undefined => {
      const saver = savers.get(fileId);
      return saver?.version === newest ? saver : undefined;
    },
    stored: (fileId: string, version: number, session: Session | undefined, save: SessionSave): void => {
      const { baseVersion, key, index, member } = save;
      const before = savers.get(fileId);
      if (before && isSaver(before, save)) return void savers.set(fileId, { ...before, version, index });
      const account = session?.issued.find(({ sessionId }) => sessionId === member)?.account;
      const ids = member === undefined ? [] : [member];
      savers.set(fileId, {
        version,
        baseVersion,
        key,
        index,
        ids,
        isWhole: false,
        ...(account ? { account } : {}),
      });
    },
    /** Die Sitzung endet: Seine übrigen Kennungen (nach einem Abriss bekommt er eine neue) gelten auch. */
    ended: (fileId: string, session: Session | undefined, isWhole: boolean): void => {
      const saver = savers.get(fileId);
      if (!session || !saver || !isFromSessionOf(saver, session)) return;
      const his = session.issued.filter(({ sessionId }) => saver.ids.includes(sessionId));
      const again = session.issued.filter(({ indexUser }) =>
        his.some((entry) => entry.indexUser === indexUser),
      );
      const ids = [...new Set([...saver.ids, ...again.map(({ sessionId }) => sessionId)])];
      savers.set(fileId, { ...saver, ids, isWhole });
    },
    forget: (fileId: string): void => void savers.delete(fileId),
  };
};

export type LastSavers = ReturnType<typeof createLastSavers>;
