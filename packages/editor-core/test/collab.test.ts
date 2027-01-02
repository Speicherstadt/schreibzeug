import { describe, expect, it } from "vitest";
import { type CreateSocket, joinSession, reconnectDelay, type SocketLike } from "../src/collab";
import { createFrameSocketIO } from "../src/frame-socket";

/** Sockets the channel opened, newest last, with what was sent through them. */
const fakeSockets = () => {
  const opened: Array<SocketLike & { sent: string[]; closed: boolean }> = [];
  const create: CreateSocket = () => {
    const socket = {
      sent: [] as string[],
      closed: false,
      send: (data: string) => socket.sent.push(data),
      close: () => {
        socket.closed = true;
      },
      onopen: null,
      onmessage: null,
      onclose: null,
    } as SocketLike & { sent: string[]; closed: boolean };
    opened.push(socket);
    return socket;
  };
  const last = () => opened.at(-1) as (typeof opened)[number];
  const receive = (message: object) => last().onmessage?.({ data: JSON.stringify(message) });
  const drop = (code?: number) => last().onclose?.(code === undefined ? undefined : { code });
  return { opened, create, last, receive, drop };
};

/** Timers that run when the test says so. */
const manualTimers = () => {
  const due: Array<{ run: () => void; ms: number }> = [];
  return {
    setTimer: (run: () => void, ms: number) => due.push({ run, ms }),
    due,
    runAll: () => {
      for (const timer of due.splice(0)) timer.run();
    },
  };
};

const session = (baseVersion: number, key = "key-1") => ({ type: "schreibzeug:session", baseVersion, key });

const recorder = () => {
  const events: string[] = [];
  return {
    events,
    listener: {
      open: () => events.push("open"),
      message: (json: string) => events.push(`message ${json}`),
      lost: () => events.push("lost"),
      restarted: () => events.push("restarted"),
    },
  };
};

describe("reconnectDelay", () => {
  it("grows from half a second and stops at five", () => {
    expect([0, 1, 2, 3, 4, 10].map(reconnectDelay)).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
  });
});

describe("joinSession", () => {
  it("resolves with the version and key the relay names, and keeps what comes before a listener", async () => {
    const sockets = fakeSockets();
    const joining = joinSession("ws://x/api/collab/1", { createSocket: sockets.create });
    sockets.receive(session(3));
    sockets.receive({ type: "license" });
    const channel = await joining;
    expect(channel.baseVersion).toBe(3);
    expect(channel.key).toBe("key-1");

    const { events, listener } = recorder();
    channel.listen(listener);
    expect(events).toEqual(["open", 'message {"type":"license"}']);
  });

  it("shows observers every message but keeps our own from the engine", async () => {
    const sockets = fakeSockets();
    const joining = joinSession("ws://x", { createSocket: sockets.create });
    sockets.receive(session(1));
    const channel = await joining;
    const observed: string[] = [];
    channel.observe((json) => observed.push(json));
    const { events, listener } = recorder();
    channel.listen(listener);

    sockets.receive({ type: "schreibzeug:saved", index: 2 });
    sockets.receive({ type: "cursor" });
    expect(observed).toEqual(['{"type":"schreibzeug:saved","index":2}', '{"type":"cursor"}']);
    expect(events).toEqual(["open", 'message {"type":"cursor"}']);
  });

  it("sends through the current socket and closes it for good", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    channel.send('{"type":"auth"}');
    expect(sockets.last().sent).toEqual(['{"type":"auth"}']);

    channel.close();
    sockets.drop();
    expect(sockets.last().closed).toBe(true);
    expect(timers.due).toEqual([]);
  });

  it("reports a lost connection, reconnects and opens again at the same version", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    const { events, listener } = recorder();
    channel.listen(listener);

    sockets.drop();
    expect(timers.due.map((timer) => timer.ms)).toEqual([500]);
    timers.runAll();
    expect(sockets.opened).toHaveLength(2);
    sockets.receive(session(1));
    expect(events).toEqual(["open", "lost", "open"]);
  });

  it("tells the listener when the relay started a new session at another version", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    const { events, listener } = recorder();
    channel.listen(listener);

    sockets.drop();
    timers.runAll();
    sockets.receive(session(2));
    expect(events.at(-1)).toBe("restarted");
  });

  it("has the document opened anew when that happens before an engine listens, which could not join then", async () => {
    const sockets = fakeSockets();
    let outdated = 0;
    const onOutdated = () => {
      outdated += 1;
    };
    const joining = joinSession("ws://x", { createSocket: sockets.create, onOutdated });
    sockets.receive(session(6));
    const channel = await joining;
    // Das Dokument lädt noch (use-session-file.ts), da nennt das Relay die neue Version (saves.ts `startOver`).
    sockets.receive(session(7));
    expect(outdated).toBe(1);
    const { events, listener } = recorder();
    channel.listen(listener);
    expect(events).toEqual(["restarted"]);
  });

  it("says which version replaced the session's, but only while connected", async () => {
    const replaced: number[] = [];
    const join = async () => {
      const sockets = fakeSockets();
      const timers = manualTimers();
      const joining = joinSession("ws://x", {
        createSocket: sockets.create,
        setTimer: timers.setTimer,
        onReplaced: (version) => replaced.push(version),
      });
      sockets.receive(session(1));
      const { events, listener } = recorder();
      (await joining).listen(listener);
      return { sockets, timers, events };
    };
    const connected = await join();
    connected.sockets.receive(session(2));
    expect(connected.events).toEqual(["open", "restarted"]);
    expect(connected.sockets.last().closed).toBe(true);
    expect(replaced).toEqual([2]);

    const back = await join();
    back.sockets.drop();
    back.timers.runAll();
    back.sockets.receive(session(2));
    expect(back.events.at(-1)).toBe("restarted");
    expect(replaced).toEqual([2]);
  });

  // During an update an editor and the relay can be of different versions (docs/internals/collaboration-protocol.md).
  it("goes on with a session when one of our own messages does not fit, and keeps it from the engine", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive({ ...session(3), region: "eu" });
    const channel = await joining;
    expect(channel).toMatchObject({ baseVersion: 3, key: "key-1" });
    const observed: string[] = [];
    channel.observe((json) => observed.push(json));
    const { events, listener } = recorder();
    channel.listen(listener);

    const unfit = [
      { type: "schreibzeug:later", index: 1 },
      { type: "schreibzeug:saved", index: "2" },
      { type: "schreibzeug:session", baseVersion: 4 },
    ];
    for (const message of unfit) sockets.receive(message);
    sockets.receive({ type: "cursor" });
    expect(observed).toEqual([...unfit, { type: "cursor" }].map((message) => JSON.stringify(message)));
    expect(events).toEqual(["open", 'message {"type":"cursor"}']);
    expect(sockets.last().closed).toBe(false);

    // Verbindet sich der Kanal neu, zählt die nächste passende Nachricht.
    sockets.drop();
    timers.runAll();
    sockets.receive({ ...session(3), region: "eu" });
    expect(events.slice(2)).toEqual(["lost", "open"]);
  });

  it("keeps trying for over a minute once it was in a session, also when joining gives up sooner", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", {
      createSocket: sockets.create,
      setTimer: timers.setTimer,
      maxAttempts: 3,
    });
    sockets.receive(session(1));
    const channel = await joining;
    const { events, listener } = recorder();
    channel.listen(listener);

    // Der Server startet neu: jeder Versuch scheitert, bis er wieder da ist.
    sockets.drop();
    const waits: number[] = [];
    while (waits.reduce((sum, ms) => sum + ms, 0) < 60_000) {
      expect(timers.due).toHaveLength(1);
      waits.push(timers.due[0]?.ms as number);
      timers.runAll();
      sockets.drop();
    }
    timers.runAll();
    sockets.receive(session(1));
    expect(events).toEqual(["open", "lost", "open"]);
  });

  it("tells the listener when it stops trying: only opening the document again helps then", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    const { events, listener } = recorder();
    channel.listen(listener);
    sockets.drop();
    while (timers.due.length > 0) {
      timers.runAll();
      sockets.drop();
    }
    expect(events).toEqual(["open", "lost", "restarted"]);
  });

  it("stops at once when the relay says why it closed for good (apps/server SOCKET_CLOSE)", async () => {
    for (const code of [4401, 4403, 4404]) {
      const sockets = fakeSockets();
      const timers = manualTimers();
      const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
      sockets.receive(session(1));
      const channel = await joining;
      const { events, listener } = recorder();
      channel.listen(listener);
      sockets.drop(1001);
      timers.runAll();
      sockets.drop(code);
      expect(timers.due).toEqual([]);
      expect(events).toEqual(["open", "lost", "restarted"]);
    }
  });

  it("sends nothing while it reconnects: a socket still connecting would throw into the engine", async () => {
    // Zehn Sekunden nach einer Frage ohne Antwort hält die Engine sich wieder für verbunden und fragt
    // erneut (sdkjs common/docscoapi.js askSaveChanges, errorTimeOut). WebSocket.send wirft vor `open`
    // (WHATWG WebSockets, InvalidStateError); für die Engine wäre das ein Ausfall (EditingError).
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    sockets.drop();
    timers.runAll();
    sockets.last().send = () => {
      throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
    };
    expect(() => channel.send('{"type":"isSaveLock"}')).not.toThrow();
  });

  it("opens nothing any more once closed, also when a retry was already due", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    sockets.drop();
    channel.close();
    timers.runAll();
    expect(sockets.opened).toHaveLength(1);
  });

  it("fails when the relay cannot be reached", async () => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", {
      createSocket: sockets.create,
      setTimer: timers.setTimer,
      maxAttempts: 2,
    });
    sockets.drop();
    timers.runAll();
    sockets.drop();
    timers.runAll();
    sockets.drop();
    await expect(joining).rejects.toThrow("not reachable");
  });
});

describe("createFrameSocketIO", () => {
  const reported: unknown[] = [];
  const frameJson = {
    JSON: { parse: (text: string) => ({ parsedByFrame: JSON.parse(text) }) },
    reportError: (error: unknown) => reported.push(error),
  };

  const connected = async (frame: Parameters<typeof createFrameSocketIO>[0] = frameJson) => {
    const sockets = fakeSockets();
    const timers = manualTimers();
    const joining = joinSession("ws://x", { createSocket: sockets.create, setTimer: timers.setTimer });
    sockets.receive(session(1));
    const channel = await joining;
    const io = createFrameSocketIO(frame, channel);
    const socket = io({ auth: { token: "t" } });
    const events: unknown[][] = [];
    for (const name of ["connect", "disconnect", "message"]) {
      socket.on(name, (...args: unknown[]) => events.push([name, ...args]));
    }
    const failed: string[] = [];
    socket.io.on("reconnect_failed", () => failed.push("reconnect_failed"));
    // The stand-in starts listening once sdkjs had the chance to register its handlers.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { sockets, timers, socket, events, failed };
  };

  it("connects once the engine has registered its handlers, keeping the auth it was given", async () => {
    const { socket, events } = await connected();
    expect(socket.auth).toEqual({ token: "t" });
    expect(events).toEqual([["connect"]]);
  });

  it("sends messages as JSON and parses replies with the frame's JSON", async () => {
    const { sockets, socket, events } = await connected();
    socket.emit("message", { type: "auth" });
    expect(sockets.last().sent).toEqual(['{"type":"auth"}']);

    sockets.receive({ type: "license" });
    expect(events.at(-1)).toEqual(["message", { parsedByFrame: { type: "license" } }]);
  });

  it("fires socket.io's events for a dropped connection and a failed reconnect", async () => {
    const { sockets, timers, events, failed } = await connected();
    sockets.drop();
    expect(events.at(-1)).toEqual(["disconnect", "transport close"]);

    timers.runAll();
    sockets.receive(session(1));
    expect(events.at(-1)).toEqual(["connect"]);

    sockets.drop();
    timers.runAll();
    sockets.receive(session(5));
    expect(failed).toEqual(["reconnect_failed"]);
  });

  describe("when the engine disconnects", () => {
    const disconnected = async () => {
      const sockets = fakeSockets();
      const joining = joinSession("ws://x", { createSocket: sockets.create });
      sockets.receive(session(1));
      const io = createFrameSocketIO({ JSON, reportError: () => {} }, await joining);
      const later = () => new Promise((resolve) => setTimeout(resolve, 0));
      const connect = () => {
        const events: unknown[][] = [];
        const socket = io({});
        for (const name of ["connect", "message"]) socket.on(name, (...args) => events.push([name, ...args]));
        return { socket, events };
      };
      const first = connect();
      await later();
      return { sockets, first, connect, later };
    };

    it("joins it again if the engine wants a new connection right away: it opens a spreadsheet anew (#768)", async () => {
      const { sockets, first, connect, later } = await disconnected();
      const old = sockets.last();
      first.socket.disconnect();
      const second = connect();
      await later();
      expect(old.closed).toBe(true);
      expect(sockets.opened).toHaveLength(2);
      sockets.receive(session(1));
      sockets.receive({ type: "license" });
      await later();
      expect(second.events).toEqual([["connect"], ["message", { type: "license" }]]);
      expect(first.events).toEqual([["connect"]]);
      expect(sockets.last().closed).toBe(false);
    });

    it("sagt es der Engine auch, wenn die neue Verbindung scheitert, bevor sie zuhört", async () => {
      const sockets = fakeSockets();
      const network = { up: true };
      const createSocket: CreateSocket = (url) => {
        const socket = sockets.create(url);
        // Firefox hält `setTimeout(…, 0)` in einem Tab im Hintergrund eine Sekunde zurück, `onclose` nicht.
        if (!network.up) queueMicrotask(() => socket.onclose?.({ code: 1006 }));
        return socket;
      };
      const timers = manualTimers();
      const joining = joinSession("ws://x", { createSocket, setTimer: timers.setTimer });
      sockets.receive(session(1));
      const io = createFrameSocketIO({ JSON, reportError: () => {} }, await joining);
      const later = () => new Promise((resolve) => setTimeout(resolve, 0));
      const first = io({});
      await later();
      network.up = false;
      first.disconnect();
      const events: unknown[][] = [];
      const second = io({});
      for (const name of ["connect", "disconnect"])
        second.on(name, (...args) => events.push([name, ...args]));
      await later();
      for (let failed = 0; failed < 3; failed += 1) {
        timers.runAll();
        await later();
      }
      expect(events).toEqual([["disconnect", "transport close"]]);
      network.up = true;
      timers.runAll();
      sockets.receive(session(1));
      expect(events.at(-1)).toEqual(["connect"]);
    });
  });

  it("reports what the engine throws in its own frame, where it notices that it failed (#658)", async () => {
    const { sockets, socket, events } = await connected();
    const error = new Error("no paragraph left");
    socket.on("message", () => {
      throw error;
    });
    sockets.receive({ type: "saveLock" });
    expect(reported).toEqual([error]);
    expect(events.at(-1)?.[0]).toBe("message");
  });

  describe("an empty save whose answer is lost with the connection (#653)", () => {
    const EMPTY_SAVE = { type: "unLockDocument", isSave: true };
    const AUTH = { type: "auth", result: 1 };
    const answer = ["message", { type: "unSaveLock", index: -1, time: -1, syncChangesIndex: -1 }];
    const auth = ["message", AUTH];

    const start = async () => {
      const link = await connected({ JSON, reportError: (error) => reported.push(error) });
      const back = () => {
        link.timers.runAll();
        link.sockets.receive(session(1));
      };
      const answers = () => link.events.filter(([, data]) => JSON.stringify(data)?.includes("unSaveLock"));
      return { ...link, back, answers };
    };

    it("answers it once the engine is signed in again, and only once", async () => {
      const { sockets, socket, events, back, answers } = await start();
      socket.emit("message", EMPTY_SAVE);
      sockets.drop();
      back();
      expect(answers()).toEqual([]);
      sockets.receive(AUTH);
      expect(events.slice(-2)).toEqual([auth, answer]);

      sockets.drop();
      back();
      sockets.receive(AUTH);
      expect(answers()).toHaveLength(1);
    });

    it("still answers if the connection breaks again before the engine is signed in", async () => {
      const { sockets, socket, events, back, answers } = await start();
      socket.emit("message", EMPTY_SAVE);
      sockets.drop();
      back();
      sockets.drop();
      back();
      expect(answers()).toEqual([]);
      sockets.receive(AUTH);
      expect(events.slice(-2)).toEqual([auth, answer]);
    });

    it("leaves the answer to the relay if it has come or still can", async () => {
      const { sockets, socket, back, answers } = await start();
      socket.emit("message", EMPTY_SAVE);
      sockets.receive({ type: "unSaveLock", index: -1 });
      sockets.drop();
      back();
      // Über die neue Verbindung gesendet: Das Relay antwortet selbst.
      socket.emit("message", EMPTY_SAVE);
      sockets.receive(AUTH);
      expect(answers()).toHaveLength(1);
    });

    it("does not answer for a save with changes, which the engine sends again, or for a mere unlock", async () => {
      const { sockets, socket, back, answers } = await start();
      socket.emit("message", { type: "saveChanges", changes: "[]" });
      socket.emit("message", { type: "unLockDocument", isSave: false });
      sockets.drop();
      back();
      sockets.receive(AUTH);
      expect(answers()).toEqual([]);
    });

    it("does not answer an engine that fails while it is signed in again (#658)", async () => {
      const { sockets, socket, back, answers } = await start();
      const failure = new Error("sdkjs");
      socket.on("message", () => {
        throw failure;
      });
      socket.emit("message", EMPTY_SAVE);
      sockets.drop();
      back();
      sockets.receive(AUTH);
      expect(reported.at(-1)).toBe(failure);
      expect(answers()).toEqual([]);
    });

    // Sonst gälte ein eigenes Speichern als angekommen, das die Engine gerade erst wiederholt.
    it("does not answer for a save with changes that follows an answered empty one", async () => {
      const { sockets, socket, back, answers } = await start();
      socket.emit("message", EMPTY_SAVE);
      sockets.receive({ type: "unSaveLock", index: -1 });
      socket.emit("message", { type: "saveChanges", changes: "[]" });
      sockets.drop();
      back();
      sockets.receive(AUTH);
      expect(answers()).toHaveLength(1);
    });

    it("answers an empty save sent while the connection is gone", async () => {
      const { sockets, socket, events, back } = await start();
      sockets.drop();
      socket.emit("message", EMPTY_SAVE);
      back();
      sockets.receive(AUTH);
      expect(events.slice(-2)).toEqual([auth, answer]);
    });

    it("does not answer when the relay does not take the engine back", async () => {
      const { sockets, socket, back, answers } = await start();
      socket.emit("message", EMPTY_SAVE);
      sockets.drop();
      back();
      sockets.receive({ type: "error", code: 4004 });
      expect(answers()).toEqual([]);
    });
  });

  describe("a lock that is freed while the connection is gone (#789)", () => {
    const cell = (guid: string) => ({ user: "ben", time: 1, block: { guid, sheetId: "1" } });
    const auth = (...locks: unknown[]) => ({ type: "auth", locks });
    const freed = (...locks: unknown[]) => ["message", { type: "releaseLock", locks }];

    const start = async () => {
      const link = await connected({ JSON, reportError: () => {} });
      const comeBack = (message: object) => {
        link.sockets.drop();
        link.timers.runAll();
        link.sockets.receive(session(1));
        link.sockets.receive(message);
      };
      const releases = () => link.events.filter(([, data]) => JSON.stringify(data)?.includes("releaseLock"));
      return { ...link, comeBack, releases };
    };

    it("tells the engine after it is signed in again, and keeps what the relay still names", async () => {
      const { sockets, events, comeBack, releases } = await start();
      sockets.receive(auth(cell("a")));
      sockets.receive({ type: "getLock", locks: { b: cell("b") } });
      expect(releases()).toEqual([]);

      comeBack(auth(cell("b")));
      expect(events.slice(-2)).toEqual([["message", auth(cell("b"))], freed(cell("a"))]);
      comeBack(auth());
      expect(events.at(-1)).toEqual(freed(cell("b")));
      comeBack(auth());
      expect(releases()).toHaveLength(2);
    });

    it("says nothing about locks the engine has already heard are free", async () => {
      const { sockets, comeBack, releases } = await start();
      sockets.receive({ type: "getLock", locks: { a: cell("a"), b: cell("b") } });
      sockets.receive({ type: "releaseLock", locks: [cell("a")] });
      sockets.receive({ type: "saveChanges", changes: [], locks: [cell("b")] });
      comeBack(auth());
      expect(releases()).toHaveLength(1);
    });

    it("knows the locks of a text document, which are named by their paragraph", async () => {
      const { sockets, events, comeBack } = await start();
      const paragraph = (block: string) => ({ user: "ben", time: 1, block });
      sockets.receive({ type: "getLock", locks: { p1: paragraph("p1"), p2: paragraph("p2") } });
      comeBack({ type: "auth", locks: { p2: paragraph("p2") } });
      expect(events.at(-1)).toEqual(freed(paragraph("p1")));
    });
  });

  it("closes the channel when the engine disconnects", async () => {
    const { sockets, socket, events } = await connected();
    socket.disconnect();
    // Am Ende des Zugs: Vorher kann sie noch eine neue wollen (frame-socket.ts `leaveUnlessBack`).
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sockets.last().closed).toBe(true);
    expect(events.at(-1)).toEqual(["disconnect", "io client disconnect"]);
  });
});
