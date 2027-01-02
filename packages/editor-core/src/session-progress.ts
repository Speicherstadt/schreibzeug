/**
 * How far a shared session is ahead of the stored file. In fast co-editing the engine counts a
 * change as saved once the relay has it (its "modified" flag drops), but the relay keeps changes
 * only as long as the session lives. What is safe is what a stored version holds, so the editor
 * follows the change log's length and the relay's `schreibzeug:saved` index (apps/server
 * src/collab/session.ts).
 */
import { collabMessage, parseMessage } from "./collab";

export type SessionProgress = {
  /** Changes of the log this copy holds: received from others or acknowledged as its own. */
  seen: number;
  /**
   * Changes of the log the newest stored version holds; -1 when it also holds some that an undo has
   * cut from the log since, so that even an empty log is ahead of it.
   */
  saved: number;
  /** How often an undo has cut the log, as the relay counts: a save says which log it holds. */
  cuts: number;
  /** Who made the newest change this copy knows of. */
  lastAuthor: "me" | "other" | null;
  /**
   * Die Kennung aus dem letzten Beitritt, den das Relay angenommen hat; ein Speichern nennt sie
   * (files-api `SessionSave`). Eine abgewiesene Wiederverbindung bringt keine neue.
   */
  member?: string;
  /**
   * Das Relay hat die Engine weggeschickt (4004, `drop`): Sie wendet nichts mehr an, hört aber weiter
   * zu (sdkjs common/docscoapi.js `_onDrop` trennt den Socket nicht). `seen` und `cuts` bleiben stehen,
   * sonst gälte ihr Speichern für Änderungen anderer, die ihre Kopie nicht hat.
   */
  sentAway?: true;
  /**
   * An derselben Version läuft inzwischen eine andere Sitzung, denn die eigene verfiel ungespeichert. Die Engine nimmt
   * das Relay dort nicht auf, und was dort gespeichert ist, hat nichts von ihren Änderungen.
   */
  isOther?: true;
  /**
   * Where the log stood when the newest version stored from here was made, if that also holds
   * changes the engine had not sent then.
   */
  unsentAt?: LogPosition | undefined;
  /**
   * Wie viele Änderungen des Protokolls die Kopie des letzten eigenen Speicherns enthielt. Anders als `saved`
   * weiß der Editor das gleich, ohne Nachricht des Relays.
   */
  ownSaved?: number;
  /** Bis wohin im Protokoll Eigenes steht: so lang, wie es nach der letzten eigenen Änderung war. */
  ownUpTo?: number;
  /**
   * Wo im Protokoll die erste Änderung von anderen steht, die die Engine beim Eintreffen der letzten
   * vielleicht noch nicht übernommen hatte (`heldIndex`).
   */
  pendingFrom?: number;
  /** Das Relay hat das letzte Senden nicht bestätigt (send-pending.ts), und seither kam nichts von ihm. */
  silent?: boolean;
};

/** How long the log is, and how often it has been cut. */
export type LogPosition = { seen: number; cuts: number };

/** What a save of this copy held (document.ts SavedDocument). */
export type OwnSave = { seen: number; unsentAt?: LogPosition | undefined };

export const initialProgress: SessionProgress = { seen: 0, saved: 0, cuts: 0, lastAuthor: null };

/** What we read of sdkjs's own messages; ours have a schema (files-api collab.ts). */
type EngineMessage = {
  type?: unknown;
  changes?: unknown;
  syncChangesIndex?: unknown;
  result?: unknown;
  sessionId?: unknown;
};

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

/** Für eine weggeschickte Kopie nur nach oben: Was das Protokoll danach verliert, ändert an ihr nichts. */
const storedUpTo = (progress: SessionProgress, index: number): SessionProgress => ({
  ...progress,
  saved: Math.max(progress.saved, index),
});

/**
 * Ein eigenes Speichern mit den ersten `seen` Änderungen ist angekommen. Sonst sagt das Relay, was es
 * wert ist; für eine weggeschickte Kopie sagt es das nicht immer, und sie speicherte immer wieder.
 */
export const ownSaveStored = (progress: SessionProgress, { seen, unsentAt }: OwnSave): SessionProgress => {
  const next = progress.sentAway ? storedUpTo(progress, seen) : progress;
  return next.unsentAt === unsentAt && next.ownSaved === seen ? next : { ...next, unsentAt, ownSaved: seen };
};

/**
 * Reads one message from the relay. The counts are the ones DocsCoServer sends and the relay
 * mirrors: `authChanges` carries the whole log, `saveChanges` (from others) and `unSaveLock` (own
 * changes placed) carry `syncChangesIndex`, the log's length after them. That may be shorter than
 * before: an undo cuts changes the engine has already sent (word/Editor/CollaborativeEditing.js
 * Send_Changes, cell/api.js _onSaveChanges, both with `deleteIndex`). Whether a stored version still
 * fits then only the relay can tell, as new changes may come in the same message.
 */
export const readProgress = (
  progress: SessionProgress,
  json: string,
  /** Ob die Engine beim Eintreffen noch Änderungen von anderen zu übernehmen hat. */
  hasPending = false,
  /** Der Schlüssel der Sitzung, in der das Dokument geöffnet wurde. */
  key?: string,
): SessionProgress => {
  const parsed = parseMessage(json);
  const own = collabMessage(parsed);
  if (own?.type === "schreibzeug:session")
    return key === undefined || own.key === key ? progress : { ...progress, isOther: true };
  if (progress.isOther && own?.type === "schreibzeug:saved") return progress;
  if (progress.sentAway)
    return own?.type === "schreibzeug:saved" ? storedUpTo(progress, own.index) : progress;
  // The relay's index is the newest version's, which may hold less than an earlier one.
  if (own?.type === "schreibzeug:saved") {
    const { index: saved, length: seen = progress.seen, cuts = progress.cuts } = own;
    // Kürzer, ohne dass vorher eine Änderung kam: Das Rückgängig ist von jemandem, der schon da war.
    const lastAuthor = seen < progress.seen ? (progress.lastAuthor ?? "other") : progress.lastAuthor;
    // Weniger Kürzungen als bisher: Der Server wurde aktualisiert, sein Journal hielt sie vorher nicht fest
    // (Migration 0012), und er zählt sie ab 0, am selben Protokoll.
    // Hält die Version Gekürztes (`holdsCut`), bleibt es dabei: -1 passt zu keiner Zählung.
    const stillAt = holdsUnsent(progress) ? cuts : holdsCut(progress) ? -1 : null;
    const moved =
      cuts < progress.cuts && stillAt !== null ? { unsentAt: { seen: progress.seen, cuts: stillAt } } : {};
    return { ...progress, ...moved, seen, saved, cuts, lastAuthor };
  }
  const message = parsed as EngineMessage | null;
  switch (message?.type) {
    case "auth":
      return message.result === 1 && typeof message.sessionId === "string"
        ? { ...progress, member: message.sessionId }
        : progress;
    case "error":
    case "drop":
      return { ...progress, sentAway: true };
    case "authChanges":
      return Array.isArray(message.changes) ? { ...progress, seen: message.changes.length } : progress;
    case "saveChanges": {
      const seen = count(message.syncChangesIndex);
      const pendingFrom = hasPending ? (progress.pendingFrom ?? progress.seen) : progress.seen;
      return seen === null ? progress : { ...progress, seen, pendingFrom, lastAuthor: "other" };
    }
    case "unSaveLock":
    case "savePartChanges": {
      const seen = count(message.syncChangesIndex);
      return seen === null ? progress : { ...progress, seen, ownUpTo: seen, lastAuthor: "me" };
    }
    default:
      return progress;
  }
};

/**
 * Whether the version stored from here holds changes that the engine sent only after it and an undo has
 * cut from the log since. The relay counts for a version what it had got by then, so its count fits
 * again; only this editor knows better. Once stored anew, `unsentAt` is gone.
 */
const holdsCut = ({ seen, cuts, unsentAt }: SessionProgress): boolean =>
  unsentAt?.seen === seen && unsentAt.cuts !== cuts;

/** Whether the session holds changes no stored version has, or lacks some the newest one has. */
export const isAhead = (progress: SessionProgress): boolean =>
  progress.seen > progress.saved || holdsCut(progress);

/**
 * Ob davon etwas von hier ist. Fremdes behält das Relay und speichern die anderen; im Zweifel, etwa nach
 * einem Rückgängig der anderen, gilt es als eigen.
 */
export const isOwnAhead = (progress: SessionProgress): boolean =>
  holdsCut(progress) ||
  (isAhead(progress) && progress.ownUpTo !== undefined && progress.ownUpTo > progress.saved);

/**
 * Whether the log has not moved since a version was stored from here with changes it does not have.
 * If the engine has nothing left to send then, an undo took them back before they were sent: the
 * relay never hears of it, and only this editor knows that the version is out of date.
 */
export const holdsUnsent = ({ seen, cuts, unsentAt }: SessionProgress): boolean =>
  unsentAt?.seen === seen && unsentAt.cuts === cuts;

/**
 * Wie viele Änderungen des Protokolls eine Kopie jetzt sicher enthält. Fremde übernimmt die Engine erst
 * nach und nach, bei offener Zelle erst danach (word/api.js, cell/api.js _autoSaveInner). Zählte ein
 * Speichern sie schon mit, speicherte sie niemand mehr.
 */
export const heldIndex = ({ seen, pendingFrom = seen }: SessionProgress, hasPending: boolean): number =>
  hasPending ? Math.min(seen, pendingFrom) : seen;

/** Waits before saving on its own: the newest author saves first, the others only if it does not. */
export const AUTOSAVE_DELAY = { author: 3_000, fallback: 15_000 } as const;

/**
 * How long to wait, after the last change, before this copy saves on its own; null when there is
 * nothing to save. One person's save stores everyone's changes, so the author of the newest change
 * goes first and the others wait longer, in case that person has left meanwhile. Solange das Relay
 * schweigt, ist nicht zu erkennen, ob nach der Kopie etwas dazukam: Dann wird langsam weitergespeichert.
 */
export const autosaveDelay = (progress: SessionProgress, modified: boolean): number | null => {
  if (!isAhead(progress) && !modified) return null;
  const slow = progress.silent || progress.lastAuthor === "other";
  return slow ? AUTOSAVE_DELAY.fallback : AUTOSAVE_DELAY.author;
};
