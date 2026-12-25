/**
 * Wie viel vom Protokoll einer Sitzung die neueste gespeicherte Version enthält, auch wenn ein
 * Rückgängig es kürzt (docs/collaboration.md, „Undo after a save“).
 */
import type { CollabMessage, SessionSave } from "@schreibzeug/files-api";

/** `savedIndex`, wenn die neueste Version Gestrichenes enthält: Auch ein leeres Protokoll ist ihr voraus. */
const OUTDATED = -1;

export type SavedLog = {
  changes: readonly unknown[];
  /** Wie viele Änderungen die neueste Version enthält, der Rest steht nur in der Sitzung; oder OUTDATED. */
  savedIndex: number;
  /**
   * Wie oft das Protokoll gekürzt wurde: Eine Kopie von vorher enthält Gestrichenes, was ihre Länge
   * nicht verrät, sobald Neues an der Stelle steht. Eine Sitzung, die eine andere fortsetzt, zählt
   * weiter (restart.ts `sessionAfter`). Nicht im Journal: Nach einem Neustart übernehmen die Editoren
   * den neuen Stand, wenn sie zurückkommen.
   */
  cuts: number;
};

/**
 * Der `savedIndex` nach dem Speichern einer Kopie (files-api `SessionSave`). Ein Editor von vor dem
 * Zählen nennt keine Kürzungen: Dann zählt die Länge, wie er es erwartet.
 */
export const savedIndexOf = (
  log: SavedLog,
  { index, cuts = log.cuts }: Pick<SessionSave, "index" | "cuts">,
) => (cuts === log.cuts ? Math.min(index, log.changes.length) : OUTDATED);

/**
 * Das Protokoll ohne seine Änderungen ab `deleteIndex`. Engines nehmen damit zurück, was sie schon
 * gesendet haben, nach einem Rückgängig oder um es nach einem Abbruch neu zu senden (sdkjs
 * word/Editor/CollaborativeEditing.js Send_Changes); meist ist es die Länge und streicht nichts.
 */
export const cutLog = <Log extends SavedLog>(log: Log, deleteIndex: unknown): Log =>
  typeof deleteIndex === "number" && deleteIndex >= 0 && deleteIndex < log.changes.length
    ? {
        ...log,
        changes: log.changes.slice(0, deleteIndex),
        cuts: log.cuts + 1,
        savedIndex: deleteIndex < log.savedIndex ? OUTDATED : log.savedIndex,
      }
    : log;

/**
 * Unsere Nachricht an alle, wie viel gespeichert ist, mit der Länge, die die Nachrichten von sdkjs
 * nicht immer sagen (session.ts `unlockDocument`, ein Verbindungsabbruch).
 */
export const savedMessage = ({ savedIndex, changes, cuts }: SavedLog): CollabMessage => ({
  type: "schreibzeug:saved",
  index: savedIndex,
  length: changes.length,
  cuts,
});

/**
 * Was von einer Nachricht an andere eine Verbindung bekommt, die nicht mitliest: noch vor ihrem `auth`,
 * abgelehnt (session.ts `restore`) oder verspätet (joining.ts `Overdue`). Nichts von sdkjs: Die Engine
 * legte Änderungen beiseite und spielte sie nach dem `auth` auch dann ein, wenn sie inzwischen gestrichen
 * sind (common/docscoapi.js _updateAuthChanges). Und nicht, wie lang das Protokoll ist, denn ihre Kopie hat
 * es nicht; nur den Index, sonst speicherte ein abgelehnter Editor immer wieder.
 */
export const forOutsider = (message: Record<string, unknown>): CollabMessage | null =>
  message.type === "schreibzeug:saved" && typeof message.index === "number"
    ? { type: "schreibzeug:saved", index: message.index }
    : null;
