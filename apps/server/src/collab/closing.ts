import type { CollabMessage } from "@schreibzeug/files-api";
import { GOING_AWAY } from "./limits";
import { closingMessage, hasUnsavedChanges, type Session } from "./session";

/** Was das Herunterfahren vom Hub braucht (hub.ts). */
type HubState = {
  connections: Map<
    string,
    {
      fileId: string;
      viewer: boolean;
      send: (message: CollabMessage) => void;
      close: (code: number, reason: string) => void;
    }
  >;
  sessions: ReadonlyMap<string, Session>;
  /** Die Dateien, zu denen gerade ein Speichern läuft. */
  saving: ReadonlyMap<string, number>;
};

/** Der Teil des Hubs für das Ende des Servers (shutdown.ts). */
export const closingOf = ({ connections, sessions, saving }: HubState) => ({
  /** Sagt allen Verbindungen, dass der Server gleich endet: Ihre Editoren speichern sofort. */
  announceClosing: () => {
    for (const { send } of connections.values()) send(closingMessage());
  },

  /**
   * Ob ein Editor noch speichern sollte: In seiner Sitzung hält keine Version das ganze Protokoll,
   * oder ein Speichern läuft. Wer nur zusieht, kann nicht speichern; auf ihn wartet niemand.
   */
  awaitsSave: (): boolean =>
    [...connections.values()].some(({ fileId, viewer }) => {
      const session = sessions.get(fileId);
      return !viewer && (saving.has(fileId) || (session !== undefined && hasUnsavedChanges(session)));
    }),

  /**
   * Trennt alle, ohne die Sitzungen zu beenden: Im Journal bleiben sie offen und ihre Teilnehmer
   * verbunden, wie nach einem Absturz, damit die Editoren nach dem Neustart in sie zurückkommen.
   */
  closeAll: () => {
    const open = [...connections.values()];
    connections.clear();
    for (const { close } of open) close(GOING_AWAY, "Server shutting down");
  },
});
