import type { CollabChannel } from "./collab";
import { followFreedLocks } from "./freed-locks";

type Handler = (...args: unknown[]) => void;

/** The frame's own window, for what the relay sends and for what the engine throws on it (see below). */
type FrameScope = { JSON: { parse: (text: string) => unknown }; reportError: (error: unknown) => void };

/** Was das Relay auf ein Speichern ohne Änderungen antwortet (apps/server collab/session.ts SAVE_UNLOCKED). */
const EMPTY_SAVE_DONE = JSON.stringify({ type: "unSaveLock", index: -1, time: -1, syncChangesIndex: -1 });

/**
 * Merkt sich, ob mit der Verbindung die Antwort auf ein Speichern ohne eigene Änderungen verloren ging. So eines
 * meldet die Engine, nachdem sie fremde Änderungen übernommen hat (`unLockDocument` mit `isSave`), und bis zur
 * Antwort sendet sie nichts mehr. Nach einem Abriss wiederholt sie nur ein Speichern mit Änderungen
 * (common/docscoapi.js _onServerClose, `_isReSaveAfterAuth`); beides zugleich steht nie aus.
 */
const followEmptySave = () => {
  const state: { connected: boolean; awaited: "relay" | "lost" | null } = { connected: false, awaited: null };
  return {
    opened: () => {
      state.connected = true;
    },
    lost: () => {
      state.connected = false;
      if (state.awaited) state.awaited = "lost";
    },
    sent: (message: unknown) => {
      const { type, isSave } = (message ?? {}) as { type?: unknown; isSave?: unknown };
      if (type === "unLockDocument" && isSave) state.awaited = state.connected ? "relay" : "lost";
    },
    /**
     * Ob die Engine nach dieser Nachricht des Relays die Antwort von hier braucht: sobald sie wieder angemeldet
     * ist. Ihre Sperren gab das Relay beim Abriss frei, auch wenn es das Speichern nie hörte.
     */
    heard: (message: unknown): boolean => {
      const { type } = (message ?? {}) as { type?: unknown };
      const isDue = type === "auth" && state.awaited === "lost";
      if (isDue || type === "unSaveLock") state.awaited = null;
      return isDue;
    },
  };
};

/**
 * Trennt die Engine die Verbindung, ist der Kanal zu Ende, außer sie will gleich eine neue: So öffnet sie eine Tabelle
 * neu, in der jemand etwas zurückgenommen hat (common/apiBase.js reopenFileWithReconnection, cell-reopen.ts). Beides
 * geschieht in einem Zug, deshalb genügt es, das Ende des Zugs abzuwarten.
 */
const leaveUnlessBack = (channel: CollabChannel) => {
  const due: { timer?: ReturnType<typeof setTimeout> | undefined } = {};
  return {
    leave: () => {
      due.timer = setTimeout(channel.close, 0);
    },
    back: (): boolean => {
      if (due.timer === undefined) return false;
      clearTimeout(due.timer);
      due.timer = undefined;
      return true;
    },
  };
};

/**
 * A stand-in for the socket.io client in the engine's frame. sdkjs takes `window.io` if it is a
 * function (common/editorscommon.js getSocketIO) and uses only this part of it
 * (common/docscoapi.js _initSocksJs): `on("connect" | "disconnect" | "connect_error" | "message")`,
 * `emit("message", data)`, `connect()`, `disconnect()`, `auth`, and `io.on / io.opts /
 * io.reconnection*`. Messages go to the relay as JSON text through the channel.
 *
 * What the relay sends is parsed with the frame's own JSON, so the objects belong to the frame:
 * sdkjs checks values with instanceof, which fails for objects from the app's window.
 *
 * Was die Engine dabei wirft, meldet der Browser im Fenster der App, denn dort hängt der WebSocket. Von ihrem
 * Ausfall erfährt sie nur in ihrem eigenen (common/apiBase.js window.onerror): Sonst nähme sie still nichts mehr an,
 * und „Speichern“ schriebe ihre kaputte Kopie in die Datei (#658).
 */
export const createFrameSocketIO = (frame: FrameScope, channel: CollabChannel) => {
  const leaving = leaveUnlessBack(channel);
  return (options: { auth?: unknown }) => {
    const isBack = leaving.back();
    const handlers = new Map<string, Handler[]>();
    const managerHandlers = new Map<string, Handler[]>();
    const fire = (name: string, ...args: unknown[]) => {
      for (const handler of handlers.get(name) ?? []) handler(...args);
    };
    const add = (map: Map<string, Handler[]>, name: string, handler: Handler) =>
      map.set(name, [...(map.get(name) ?? []), handler]);
    let stopListening = () => {};
    const emptySave = followEmptySave();
    const freedSince = followFreedLocks();

    const socket = {
      auth: options.auth,
      on: (name: string, handler: Handler) => {
        add(handlers, name, handler);
        return socket;
      },
      emit: (name: string, data: unknown) => {
        if (name !== "message") return socket;
        emptySave.sent(data);
        channel.send(JSON.stringify(data));
        return socket;
      },
      connect: () => socket,
      disconnect: () => {
        stopListening();
        leaving.leave();
        fire("disconnect", "io client disconnect");
        return socket;
      },
      io: {
        opts: {},
        on: (name: string, handler: Handler) => add(managerHandlers, name, handler),
        reconnectionAttempts: () => {},
        reconnectionDelay: () => {},
        reconnectionDelayMax: () => {},
      },
    };

    // sdkjs registers its handlers right after io() returns; connect once it has.
    setTimeout(() => {
      // Erst jetzt, sonst kann der erste Versuch scheitern, bevor die Engine zuhört: Im Hintergrund wartet der Zeitgeber.
      if (isBack) channel.rejoin();
      stopListening = channel.listen({
        open: () => {
          emptySave.opened();
          fire("connect");
        },
        message: (json) => {
          try {
            const message = frame.JSON.parse(json);
            const isAnswerDue = emptySave.heard(message);
            const freed = freedSince(message);
            fire("message", message);
            if (freed) fire("message", frame.JSON.parse(JSON.stringify(freed)));
            if (isAnswerDue) fire("message", frame.JSON.parse(EMPTY_SAVE_DONE));
          } catch (error) {
            frame.reportError(error);
          }
        },
        // socket.io's reason for a dropped connection; sdkjs then waits for "connect" to restore.
        lost: () => {
          emptySave.lost();
          fire("disconnect", "transport close");
        },
        restarted: () => {
          for (const handler of managerHandlers.get("reconnect_failed") ?? []) handler();
        },
      });
    }, 0);

    return socket;
  };
};
