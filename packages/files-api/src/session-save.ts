/** Was ein Editor aus einer gemeinsamen Sitzung beim Speichern über seine Kopie sagt. */

/**
 * Sent with a save from a shared session as `<base version>:<n>:<key>`: the session it comes from
 * (the version that session started at and the key the relay gave it) and how many changes of its
 * log the stored file holds, so the relay knows the version is that session's own (apps/server
 * collab/saves.ts `stored`).
 */
export const SESSION_SAVE_HEADER = "x-schreibzeug-session-save";

/**
 * Daneben, wie oft ein Rückgängig das Protokoll schon gekürzt hatte, als die Kopie entstand: `<n>`
 * allein zählt vielleicht Änderungen, die nicht mehr darin stehen. Ein eigener Kopf, weil ein älterer
 * Server ihn übergeht, einen längeren SESSION_SAVE_HEADER aber für keinen hielte.
 */
const SESSION_CUTS_HEADER = "x-schreibzeug-session-cuts";

/**
 * Und wer speichert: die Kennung, die das Relay dem Editor bei seinem letzten Beitritt gab (`auth`).
 * Daran erkennt es, ob der Editor noch teilnimmt, und nach einem Neustart eine Kopie von vorher.
 */
const SESSION_MEMBER_HEADER = "x-schreibzeug-session-member";

/** Und dass die Datei aus der Kopie erst gemacht ist (`SessionSave.replaces`). */
const SESSION_REPLACES_HEADER = "x-schreibzeug-session-replaces";

/**
 * `key` is missing only from an editor loaded before sessions had one (`<base version>:<n>`): the
 * relay then knows the session by its version alone, as that editor expects. `cuts` is missing from
 * one loaded before the relay counted them.
 */
export type SessionSave = {
  baseVersion: number;
  index: number;
  key?: string;
  cuts?: number;
  member?: string | undefined;
  /** Das Konto, das speichert: vom Server ergänzt, nie aus der Anfrage. Die anderen kennen `member` auch. */
  account?: string;
  /**
   * Die Datei entstand aus der Kopie, hält aber mehr, als im Dokument der anderen steht: eine digitale Signatur,
   * erkannten Text, oder was das Relay vor dem Trennen nicht mehr annahm. Das nächste Speichern aus der Sitzung
   * verdrängte das, also endet sie mit dieser Version.
   */
  replaces?: boolean;
};

/** What a server asks of its relay for a save from a shared session (apps/server collab/hub.ts). */
export type SessionSaves = {
  /**
   * The save starts: false when its copy is known to be old (apps/server collab/restart.ts `isOld`).
   * Each save begun with true ends with `stored` or `abandon`. `newest` is the file's newest version;
   * without it, a copy with unsent changes from an ended session counts as old (`last-saver.ts`).
   */
  begin: (fileId: string, save: SessionSave, newest?: number) => boolean;
  /** The save was stored as `version`. */
  stored: (fileId: string, version: number, save: SessionSave) => void;
  /** The save stored nothing. */
  abandon: (fileId: string) => void;
  /**
   * Ob eine Version die der Sitzung ersetzen darf: eine aus ihrem Dokument gemachte (`from`, `SessionSave.replaces`),
   * wenn ihr keine Änderung fehlt, und eine von außen (ohne `from`), wenn alles gespeichert ist. Nach true nimmt das
   * Relay kein anderes Speichern der Datei an, bis `replaced` kommt.
   */
  mayReplace: (fileId: string, from: SessionSave | null, newest?: number) => boolean;
  /** So eine Version ist gespeichert, oder null, wenn nicht: Die Sitzung ist zu Ende, und die nächste beginnt an ihr. */
  replaced: (fileId: string, version: number | null, from: SessionSave | null) => void;
};

/** The header's value for a save. */
export const sessionSaveHeader = ({ baseVersion, index, key }: SessionSave): string =>
  key === undefined ? `${baseVersion}:${index}` : `${baseVersion}:${index}:${key}`;

/** Die Köpfe, mit denen ein Editor aus einer Sitzung speichert. */
export const sessionSaveHeaders = (save: SessionSave): Record<string, string> => ({
  [SESSION_SAVE_HEADER]: sessionSaveHeader(save),
  ...(save.cuts === undefined ? {} : { [SESSION_CUTS_HEADER]: String(save.cuts) }),
  ...(save.member ? { [SESSION_MEMBER_HEADER]: save.member } : {}),
  ...(save.replaces ? { [SESSION_REPLACES_HEADER]: "1" } : {}),
});

/** Dasselbe, wie der Server es aus einer Anfrage liest (`sessionSaveOf`), mit dem Konto, von dem sie kommt. */
export const readSessionSave = (
  header: (name: string) => string | undefined,
  account?: string,
): SessionSave | null => {
  const save = sessionSaveOf(header(SESSION_SAVE_HEADER), {
    cuts: header(SESSION_CUTS_HEADER),
    member: header(SESSION_MEMBER_HEADER),
  });
  if (!save) return null;
  const replaces = header(SESSION_REPLACES_HEADER) === "1";
  return { ...save, ...(account === undefined ? {} : { account }), ...(replaces ? { replaces } : {}) };
};

/** What a save says it holds, or null for a save from outside a session. */
export const sessionSaveOf = (
  header: string | undefined,
  { cuts, member }: { cuts?: string | undefined; member?: string | undefined } = {},
): SessionSave | null => {
  const match = /^(\d{1,9}):(\d{1,9})(?::([0-9a-f-]{1,64}))?$/.exec(header ?? "");
  if (!match) return null;
  return {
    baseVersion: Number(match[1]),
    index: Number(match[2]),
    ...(match[3] === undefined ? {} : { key: match[3] }),
    ...(cuts !== undefined && /^\d{1,9}$/.test(cuts) ? { cuts: Number(cuts) } : {}),
    ...(member && /^[0-9a-f-]{1,64}$/.test(member) ? { member } : {}),
  };
};
