/**
 * The connection to the collaboration relay (apps/server src/collab): one WebSocket per open
 * document, JSON text both ways. It reconnects on its own; what sdkjs makes of a reconnect is up
 * to sdkjs (frame-socket.ts hands it the events socket.io would fire).
 */
import { type CollabMessage, collabMessageSchema } from "@schreibzeug/files-api";

export type SocketLike = {
  send: (data: string) => void;
  close: () => void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event?: { code: number }) => void) | null;
};

export type CreateSocket = (url: string) => SocketLike;

export type ChannelListener = {
  open: () => void;
  message: (json: string) => void;
  /** The connection dropped; it tries to reconnect until `open` or `restarted`. */
  lost: () => void;
  /**
   * Das Dokument muss neu geöffnet werden: Das Relay begann eine neue Sitzung an einer anderen Version,
   * schickte diese Verbindung für immer weg oder blieb unerreichbar.
   */
  restarted: () => void;
};

export type CollabChannel = {
  /** The file version the session started from: open this one, then the changes follow. */
  baseVersion: number;
  /** The relay's key of the session: a save sends it along (files-api SESSION_SAVE_HEADER). */
  key: string;
  send: (json: string) => void;
  /**
   * The engine's listener: gets sdkjs's messages only, not ours (`schreibzeug:…`). Messages that came
   * before it are replayed to it.
   */
  listen: (listener: ChannelListener) => () => void;
  /**
   * Watches every message from the relay, ours included, from the moment it is delivered. Nach einem Abriss ist die
   * erste wieder `schreibzeug:session`: Ihr Schlüssel sagt, ob es noch dieselbe Sitzung ist.
   */
  observe: (observer: (json: string) => void) => () => void;
  /**
   * Beginnt mit einer neuen Verbindung von vorn, als wäre die Datei gerade erst geöffnet: für eine Engine, die sie
   * selbst neu öffnet (frame-socket.ts). Wer schon mitliest (`observe`), liest weiter mit.
   */
  rejoin: () => void;
  close: () => void;
};

/** What a relay message says, or null for broken text. */
export const parseMessage = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

/** Eine unserer Nachrichten, oder null für jede andere und für eine, die nicht zum Schema passt. */
export const collabMessage = (message: unknown): CollabMessage | null =>
  collabMessageSchema.safeParse(message).data ?? null;

/**
 * Unsere eigenen Nachrichten; sdkjs sieht sie nie. Es zählt der Name, nicht das Schema: Auch eine
 * Nachricht, die nur ein neuerer Server kennt, geht die Engine nichts an.
 */
const isOwnMessage = (json: string): boolean => {
  const type = (parseMessage(json) as { type?: unknown } | null)?.type;
  return typeof type === "string" && type.startsWith("schreibzeug:");
};

/**
 * So viele Versuche in Folge, wieder in eine Sitzung zu kommen, rund 90 Sekunden: Ein Update
 * startet den Server neu, und der Container braucht dafür länger als ein paar Sekunden.
 */
const RECONNECT_ATTEMPTS = 20;

/**
 * Damit schließt das Relay für immer (apps/server collab/limits.ts SOCKET_CLOSE): Anmeldung beendet,
 * Zugriff entzogen, Datei nicht gefunden.
 */
const FINAL_CODES: ReadonlySet<number | undefined> = new Set([4401, 4403, 4404]);

/** Waits between reconnects, growing to a few seconds. */
export const reconnectDelay = (attempt: number): number => Math.min(500 * 2 ** attempt, 5_000);

type SessionStart = Extract<CollabMessage, { type: "schreibzeug:session" }>;

/** The relay's `schreibzeug:session` message, or null for anything else. */
const sessionStart = (json: string): SessionStart | null => {
  const message = collabMessage(parseMessage(json));
  return message?.type === "schreibzeug:session" ? message : null;
};

export type JoinOptions = {
  createSocket?: CreateSocket;
  /** Gives up joining after this many failed attempts; once in a session: RECONNECT_ATTEMPTS. */
  maxAttempts?: number;
  setTimer?: (run: () => void, ms: number) => void;
  /** The session went on at another version before the engine listened: join again, nothing is lost. */
  onOutdated?: () => void;
  /**
   * The same once the engine listens, while connected: someone stored `version` in place of the session's. The
   * engine is told too (`restarted`), and its editor first saves what is left.
   */
  onReplaced?: (version: number) => void;
};

/** Beendet eine Verbindung, die nichts mehr zu sagen hat; sonst verbände sie sich nach ihrem Ende noch einmal. */
const discard = (socket: SocketLike): void => {
  socket.onmessage = null;
  socket.onclose = null;
  socket.close();
};

/**
 * Connects to a file's session and resolves once the relay said which version to open. Messages
 * before the engine listens (the license comes right after) are kept for it.
 */
export const joinSession = (
  url: string,
  {
    createSocket = (target) => new WebSocket(target) as unknown as SocketLike,
    maxAttempts = RECONNECT_ATTEMPTS,
    setTimer = (run, ms) => setTimeout(run, ms),
    onOutdated,
    onReplaced,
  }: JoinOptions = {},
): Promise<CollabChannel> =>
  new Promise((resolve, reject) => {
    let listener: ChannelListener | null = null;
    const observers = new Set<(json: string) => void>();
    const pending: string[] = [];
    let socket: SocketLike;
    let baseVersion: number | null = null;
    /** Warum hier nichts mehr verbindet: Die Seite ist verlassen, oder das Dokument muss neu geöffnet werden. */
    let closed: false | "left" | "ended" = false;
    let attempt = 0;
    let open = false;

    const deliver = (json: string) => {
      for (const observer of observers) observer(json);
      if (!isOwnMessage(json)) listener?.message(json);
    };

    const channel = ({ baseVersion: version, key }: SessionStart): CollabChannel => ({
      baseVersion: version,
      key,
      // Die Engine hält sich nach einer Frage ohne Antwort auch getrennt wieder für verbunden (sdkjs
      // common/docscoapi.js askSaveChanges): Beim Verbindungsaufbau würfe `send` in sie hinein. Verloren
      // geht nichts, nach dem Beitritt fragt sie erneut.
      send: (json) => {
        if (open) socket.send(json);
      },
      listen: (next) => {
        // Ihre Sitzung verfiel, während die Engine noch lud: Speichern könnte sie in der neuen nicht, ihr fehlt der
        // Schlüssel. Verloren ist noch nichts.
        if (pending.some((json) => (sessionStart(json)?.key ?? key) !== key)) {
          end();
          onOutdated?.();
        }
        listener = next;
        // Es endete, während die Engine noch lud: Anmelden darf sie sich dann nicht mehr.
        if (closed === "ended") next.restarted();
        else if (open) next.open();
        for (const json of pending.splice(0)) deliver(json);
        return () => {
          if (listener === next) listener = null;
        };
      },
      observe: (observer) => {
        observers.add(observer);
        return () => observers.delete(observer);
      },
      // Ist hier schon Schluss, verbindet `connect` nicht mehr.
      rejoin: () => {
        discard(socket);
        open = false;
        attempt = 0;
        pending.length = 0;
        connect();
      },
      close: () => {
        closed = "left";
        socket.close();
      },
    });

    /**
     * Endgültig vorbei. Die Verbindung geht mit: In einer neuen Sitzung hielte der Editor sonst deren
     * Speichern für seines, und sein ungespeicherter Rest gälte als gespeichert.
     */
    const end = () => {
      closed = "ended";
      socket.close();
      listener?.restarted();
    };

    const connect = () => {
      // Die Seite ist verlassen, während ein Versuch schon anstand: Sonst bliebe seine Verbindung offen.
      if (closed) return;
      socket = createSocket(url);
      socket.onmessage = ({ data }) => {
        if (typeof data !== "string") return;
        const start = sessionStart(data);
        if (start !== null) {
          const wasOpen = open;
          attempt = 0;
          open = true;
          if (baseVersion === null) {
            baseVersion = start.baseVersion;
            resolve(channel(start));
          } else if (start.baseVersion !== baseVersion) {
            end();
            if (!listener) onOutdated?.();
            else if (wasOpen) onReplaced?.(start.baseVersion);
          } else if (listener) {
            deliver(data);
            listener.open();
          } else pending.push(data);
          return;
        }
        if (listener) deliver(data);
        else pending.push(data);
      };
      socket.onclose = (event) => {
        const wasOpen = open;
        open = false;
        if (closed) return;
        if (baseVersion === null && attempt >= maxAttempts) {
          reject(new Error("The collaboration server is not reachable."));
          return;
        }
        if (wasOpen) listener?.lost();
        if (baseVersion !== null && (attempt >= RECONNECT_ATTEMPTS || FINAL_CODES.has(event?.code))) {
          end();
          return;
        }
        // Der erste Versuch nach `rejoin`: Die Engine hält sich noch für verbunden, und niemand sähe, dass es hakt.
        if (!wasOpen && attempt === 0) listener?.lost();
        // Hat sie inzwischen neu angefangen (`rejoin`), gibt es schon eine andere.
        const lost = socket;
        setTimer(() => socket === lost && connect(), reconnectDelay(attempt));
        attempt += 1;
      };
    };
    connect();
  });
