/** Der Teil des Hubs für das Ende des Servers (shutdown.ts): wer noch speichern soll, und wie lange es dauert. */
import type { CollabMessage } from "@schreibzeug/files-api";
import { hasUnsavedChanges, type Session } from "./session";

/**
 * So lange hat ein Editor, bevor der nächste der Sitzung speichern soll: Meist reicht das Speichern des
 * ersten für alle, und jedes weitere wäre eine Version mehr. In die Frist (shutdown.ts `SAVE_GRACE_MS`)
 * passen so drei.
 */
const TURN_MS = 2_000;

type HubState = {
  connections: Map<string, { fileId: string; send: (message: CollabMessage) => void }>;
  sessions: ReadonlyMap<string, Session>;
  /** Die Dateien, zu denen gerade ein Speichern läuft. */
  saving: ReadonlyMap<string, number>;
};

/** Wer speichern kann, zuerst der Autor der letzten Änderung: Seine Kopie hat am ehesten alles. */
const editorsOf = ({ participants, changes }: Session) => {
  const editors = participants.filter(({ view }) => !view);
  const author = changes.at(-1)?.user;
  return [...editors.filter(({ id }) => id === author), ...editors.filter(({ id }) => id !== author)];
};

export const closingOf = ({ connections, sessions, saving }: HubState) => ({
  /** Sagt allen, dass der Server endet, und den Editoren einer Sitzung nacheinander, dass sie speichern sollen. */
  announceClosing: () => {
    for (const [id, { fileId, send }] of connections) {
      const session = sessions.get(fileId);
      const turn = session ? editorsOf(session).findIndex(({ connectionId }) => connectionId === id) : -1;
      send({ type: "schreibzeug:closing", ...(turn === -1 ? {} : { saveAfter: turn * TURN_MS }) });
    }
  },

  /** Ob ein Speichern läuft oder noch kommen kann: Jemand, der bearbeiten darf, hat Ungespeichertes in der Sitzung. */
  awaitsSave: (): boolean =>
    saving.size > 0 ||
    [...sessions.values()].some((session) => hasUnsavedChanges(session) && editorsOf(session).length > 0),

  /**
   * Vergisst die Verbindungen, bevor ihre Sockets schließen: Sonst endete eine ganz gespeicherte Sitzung
   * noch, und ihre Editoren müssten das Dokument nach dem Neustart neu öffnen. So bleibt sie im Journal
   * offen, wie nach einem Absturz.
   */
  letGo: () => connections.clear(),
});
