/**
 * The connection to the collaboration relay (apps/server src/collab): one WebSocket per open
 * document, JSON text both ways. It reconnects on its own; what sdkjs makes of a reconnect is up
 * to sdkjs (frame-socket.ts hands it the events socket.io would fire).
 */
import { type ClosingAnswer, type CollabMessage, collabMessageSchema } from "@schreibzeug/files-api";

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
  /** The connection dropped; a reconnect follows. */
  lost: () => void;
  /**
   * The document must be opened again: the relay started a new session at another version, sent this
   * connection away for good, or stayed out of reach.
   */
  restarted: () => void;
};

export type CollabChannel = {
  /** The file version the session started from: open this one, then the changes follow. */
  baseVersion: number;
  /** The relay's key of the session: a save sends it along (files-api SESSION_SAVE_HEADER). */
  key: string;
  send: (json: string) => void;
  /** Sagt dem Server, der herunterfährt, ob hier noch etwas offen ist (files-api ClosingAnswer). */
  answerClosing: (pending: boolean) => void;
  /**
   * The engine's listener: gets sdkjs's messages only, not ours (`schreibzeug:…`). Messages that came
   * before it are replayed to it.
   */
  listen: (listener: ChannelListener) => () => void;
  /** Watches every message from the relay, ours included, from the moment it is delivered. */
  observe: (observer: (json: string) => void) => () => void;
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
 * So viele Versuche in Folge, wieder in eine Sitzung zu kommen, gut eineinhalb Minuten: Ein Update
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
  }: JoinOptions = {},
): Promise<CollabChannel> =>
  new Promise((resolve, reject) => {
    let listener: ChannelListener | null = null;
    const observers = new Set<(json: string) => void>();
    const pending: string[] = [];
    let socket: SocketLike;
    let baseVersion: number | null = null;
    let closed = false;
    let attempt = 0;
    let open = false;

    const deliver = (json: string) => {
      for (const observer of observers) observer(json);
      if (!isOwnMessage(json)) listener?.message(json);
    };

    const channel = ({ baseVersion: version, key }: SessionStart): CollabChannel => ({
      baseVersion: version,
      key,
      send: (json) => socket.send(json),
      answerClosing: (pending) =>
        socket.send(JSON.stringify({ type: "schreibzeug:closing", pending } satisfies ClosingAnswer)),
      listen: (next) => {
        listener = next;
        if (open) next.open();
        for (const json of pending.splice(0)) deliver(json);
        return () => {
          if (listener === next) listener = null;
        };
      },
      observe: (observer) => {
        observers.add(observer);
        return () => observers.delete(observer);
      },
      close: () => {
        closed = true;
        socket.close();
      },
    });

    const connect = () => {
      socket = createSocket(url);
      socket.onmessage = ({ data }) => {
        if (typeof data !== "string") return;
        const start = sessionStart(data);
        if (start !== null) {
          attempt = 0;
          open = true;
          if (baseVersion === null) {
            baseVersion = start.baseVersion;
            resolve(channel(start));
          } else if (start.baseVersion !== baseVersion) {
            listener?.restarted();
          } else {
            listener?.open();
          }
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
        if (attempt >= RECONNECT_ATTEMPTS || (baseVersion !== null && FINAL_CODES.has(event?.code))) {
          listener?.restarted();
          return;
        }
        setTimer(connect, reconnectDelay(attempt));
        attempt += 1;
      };
    };
    connect();
  });
