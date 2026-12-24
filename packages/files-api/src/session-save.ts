/** Was ein Editor aus einer gemeinsamen Sitzung beim Speichern über seine Kopie sagt. */

/**
 * Sent with a save from a shared session as `<base version>:<n>:<key>`: the session it comes from
 * (the version that session started at and the key the relay gave it) and how many changes of its
 * log the stored file holds, so the relay knows the version is that session's own (apps/server
 * collab/hub.ts `stored`).
 */
export const SESSION_SAVE_HEADER = "x-schreibzeug-session-save";

/**
 * Daneben, wie oft ein Rückgängig das Protokoll schon gekürzt hatte, als die Kopie entstand: `<n>`
 * allein zählt vielleicht Änderungen, die nicht mehr darin stehen. Ein eigener Kopf, weil ein älterer
 * Server ihn übergeht, einen längeren SESSION_SAVE_HEADER aber für keinen hielte.
 */
const SESSION_CUTS_HEADER = "x-schreibzeug-session-cuts";

/**
 * `key` is missing only from an editor loaded before sessions had one (`<base version>:<n>`): the
 * relay then knows the session by its version alone, as that editor expects. `cuts` is missing from
 * one loaded before the relay counted them.
 */
export type SessionSave = { baseVersion: number; index: number; key?: string; cuts?: number };

/** What a server asks of its relay for a save from a shared session (apps/server collab/hub.ts). */
export type SessionSaves = {
  /**
   * The save starts: whether it comes from the file's session open now (a copy of one that is gone
   * is old). Each begun save ends with `stored` or `abandon`.
   */
  begin: (fileId: string, save: SessionSave) => boolean;
  /** The save was stored as `version`. */
  stored: (fileId: string, version: number, save: SessionSave) => void;
  /** The save stored nothing. */
  abandon: (fileId: string) => void;
};

/** The header's value for a save. */
export const sessionSaveHeader = ({ baseVersion, index, key }: SessionSave): string =>
  key === undefined ? `${baseVersion}:${index}` : `${baseVersion}:${index}:${key}`;

/** Die Köpfe, mit denen ein Editor aus einer Sitzung speichert. */
export const sessionSaveHeaders = (save: SessionSave): Record<string, string> => ({
  [SESSION_SAVE_HEADER]: sessionSaveHeader(save),
  ...(save.cuts === undefined ? {} : { [SESSION_CUTS_HEADER]: String(save.cuts) }),
});

/** Dasselbe, wie der Server es aus einer Anfrage liest (`sessionSaveOf`). */
export const readSessionSave = (header: (name: string) => string | undefined): SessionSave | null =>
  sessionSaveOf(header(SESSION_SAVE_HEADER), header(SESSION_CUTS_HEADER));

/** What a save says it holds, or null for a save from outside a session. */
export const sessionSaveOf = (header: string | undefined, cuts?: string): SessionSave | null => {
  const match = /^(\d{1,9}):(\d{1,9})(?::([0-9a-f-]{1,64}))?$/.exec(header ?? "");
  if (!match) return null;
  return {
    baseVersion: Number(match[1]),
    index: Number(match[2]),
    ...(match[3] === undefined ? {} : { key: match[3] }),
    ...(cuts !== undefined && /^\d{1,9}$/.test(cuts) ? { cuts: Number(cuts) } : {}),
  };
};
