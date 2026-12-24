import { type CollabMessage, closingAnswerSchema } from "@schreibzeug/files-api";
import { GOING_AWAY } from "./limits";
import { closingMessage, hasUnsavedChanges, type Incoming, type Session } from "./session";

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
  now: () => number;
};

/** So lange hat ein Editor für seine Antwort; einer, der die Nachricht nicht kennt, gibt keine. */
const ANSWER_MS = 1_000;

/** Wann eine Verbindung vom Ende erfuhr, und ob ihr Editor noch etwas offen hat (ohne Antwort: null). */
type Told = { at: number; pending: boolean | null };

/** Der Teil des Hubs für das Ende des Servers (shutdown.ts). */
export const closingOf = ({ connections, sessions, saving, now }: HubState) => {
  const told = new Map<string, Told>();

  const isUnsaved = (fileId: string): boolean => {
    const session = sessions.get(fileId);
    return saving.has(fileId) || (session !== undefined && hasUnsavedChanges(session));
  };

  /** Ob der Editor einer Verbindung noch etwas offen hat oder die Antwort noch kommen kann. */
  const mayBePending = (connectionId: string): boolean => {
    const state = told.get(connectionId);
    return state !== undefined && (state.pending ?? now() - state.at <= ANSWER_MS);
  };

  return {
    /** Sagt allen, die es noch nicht wissen, dass der Server gleich endet: Ihre Editoren speichern sofort. */
    announceClosing: () => {
      for (const [id, { send }] of connections) {
        if (told.has(id)) continue;
        told.set(id, { at: now(), pending: null });
        send(closingMessage());
      }
    },

    /** Die Antwort eines Editors (files-api `closingAnswerSchema`). */
    answerClosing: (connectionId: string, data: Incoming) => {
      const state = told.get(connectionId);
      const answer = closingAnswerSchema.safeParse(data).data;
      if (state && answer) told.set(connectionId, { ...state, pending: answer.pending });
    },

    /**
     * Ob ein Editor noch speichern sollte: Er sagt es selbst, denn die Engine sendet beim Tippen mit
     * Verzug, oder in seiner Sitzung hält keine Version das ganze Protokoll. Wer nur zusieht, kann
     * nicht speichern; auf ihn wartet niemand.
     */
    awaitsSave: (): boolean =>
      [...connections].some(([id, { fileId, viewer }]) => !viewer && (mayBePending(id) || isUnsaved(fileId))),

    /**
     * Trennt alle, ohne die Sitzungen zu beenden: Im Journal bleiben sie offen und ihre Teilnehmer
     * verbunden, wie nach einem Absturz, damit die Editoren nach dem Neustart in sie zurückkommen.
     */
    closeAll: () => {
      const open = [...connections.values()];
      connections.clear();
      for (const { close } of open) close(GOING_AWAY, "Server shutting down");
    },
  };
};
