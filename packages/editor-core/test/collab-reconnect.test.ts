import { describe, expect, it } from "vitest";
import { type CreateSocket, joinSession, type SocketLike } from "../src/collab";

type Fake = SocketLike & { closed: boolean };

const setup = (maxAttempts = 3) => {
  const opened: Fake[] = [];
  const due: Array<{ run: () => void; ms: number }> = [];
  const waits: number[] = [];
  const createSocket: CreateSocket = () => {
    const socket: Fake = {
      closed: false,
      send: () => {},
      close: () => {
        socket.closed = true;
      },
      onopen: null,
      onmessage: null,
      onclose: null,
    };
    opened.push(socket);
    return socket;
  };
  const told: string[] = [];
  const joining = joinSession("ws://x", {
    onOutdated: () => void told.push("outdated"),
    onReplaced: (version) => void told.push(`replaced ${version}`),
    createSocket,
    maxAttempts,
    setTimer: (run, ms) => {
      waits.push(ms);
      due.push({ run, ms });
    },
  });
  const last = () => opened.at(-1) as Fake;
  const receive = (message: object) => last().onmessage?.({ data: JSON.stringify(message) });
  const drop = (code?: number) => last().onclose?.(code === undefined ? undefined : { code });
  const retry = () => {
    for (const { run } of due.splice(0)) run();
  };
  const events: string[] = [];
  const listener = {
    open: () => events.push("open"),
    message: () => events.push("message"),
    lost: () => events.push("lost"),
    restarted: () => events.push("restarted"),
  };
  return { joining, told, opened, due, waits, last, receive, drop, retry, events, listener };
};

const session = (baseVersion: number, key = "k") => ({ type: "schreibzeug:session", baseVersion, key });
const sum = (values: number[]) => values.reduce((total, ms) => total + ms, 0);

describe("joinSession, Versuche und Verlassen", () => {
  it("schließt auch eine Verbindung, die gerade erst zustande kommt", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    at.drop();
    at.retry();
    channel.close();
    expect(at.last().closed).toBe(true);
    at.drop();
    expect(at.due).toEqual([]);
  });

  it("zählt nach jeder Rückkehr in die Sitzung wieder von vorn", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    channel.listen(at.listener);
    for (let outage = 0; outage < 3; outage += 1) {
      at.drop();
      for (let failed = 0; failed < 14; failed += 1) {
        at.retry();
        at.drop();
      }
      at.retry();
      at.receive(session(1));
    }
    expect(at.events).toEqual(["open", "lost", "open", "lost", "open", "lost", "open"]);
    at.waits.length = 0;
    at.drop();
    expect(at.waits).toEqual([500]);
  });

  it.each([undefined, 1001, 1006, 1009, 1011, 1012, 4400])(
    "gibt nach rund 90 Sekunden auf, auch wenn der Server annimmt und gleich schließt (%s)",
    async (code) => {
      const at = setup();
      at.receive(session(1));
      const channel = await at.joining;
      channel.listen(at.listener);
      at.drop(code);
      while (at.due.length > 0 && at.waits.length < 100) {
        at.retry();
        at.last().onopen?.();
        at.drop(code);
      }
      // docs/internals/collaboration-saving.md: 20 Versuche; 0,5 + 1 + 2 + 4 + 16 × 5 s.
      expect(at.waits).toHaveLength(20);
      expect(sum(at.waits)).toBe(87_500);
      expect(at.events).toEqual(["open", "lost", "restarted"]);
    },
  );

  it.each([undefined, 4401, 4403, 4404])(
    "scheitert beim ersten Öffnen nach drei Wiederholungen, 3,5 Sekunden, mit jedem Code (%s)",
    async (code) => {
      const at = setup();
      const failed = at.joining.then(
        () => "joined",
        () => "failed",
      );
      at.drop(code);
      while (at.due.length > 0 && at.waits.length < 100) {
        at.retry();
        at.drop(code);
      }
      expect(at.waits).toEqual([500, 1000, 2000]);
      expect(await Promise.race([failed, new Promise((done) => setTimeout(done, 20, "hängt"))])).toBe(
        "failed",
      );
    },
  );
});

it("sagt nach einem Abriss, in welcher Sitzung sie jetzt ist, und bleibt auch in einer anderen verbunden", async () => {
  const at = setup();
  at.receive(session(1));
  const channel = await at.joining;
  channel.listen(at.listener);
  const heard: unknown[] = [];
  channel.observe((json) => heard.push(JSON.parse(json)));
  at.drop();
  at.retry();
  at.receive(session(1));
  // Ihre Sitzung verfiel ungespeichert, und jemand anderes begann eine neue.
  at.drop();
  at.retry();
  at.receive(session(1, "andere"));
  expect(heard).toEqual([session(1), session(1, "andere")]);
  // Solange dort noch niemand etwas geändert hat, nimmt das Relay ihre Kopie an (collab/saves.ts `standingOf`).
  expect(at.last().closed).toBe(false);
  expect(at.events).toEqual(["open", "lost", "open", "lost", "open"]);
  expect(at.told).toEqual([]);
});

describe("joinSession, solange die Engine noch lädt", () => {
  it("sagt es auch einer Engine, die erst danach zuhört, wenn das Relay für immer schloss", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    // Die Datei wird noch umgewandelt (document.ts `converted`), da schließt das Relay mit 4404.
    at.drop(1006);
    at.retry();
    at.drop(4404);
    channel.listen(at.listener);
    expect(at.due).toEqual([]);
    expect(at.events).toContain("restarted");
  });

  it("öffnet die Datei neu, wenn an derselben Version inzwischen eine andere Sitzung läuft", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    at.drop(1006);
    at.retry();
    at.receive(session(1, "andere"));
    channel.listen(at.listener);
    expect(at.told).toEqual(["outdated"]);
    expect(at.events).toEqual(["restarted"]);
  });

  it("meldet ihr keine Sitzung an einer anderen Version als ihre eigene", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    // Version 1 wird noch umgewandelt, da kommt der Kanal in einer Sitzung an Version 2 zurück.
    at.drop(1006);
    at.retry();
    at.receive(session(2));
    channel.listen(at.listener);
    expect(at.events).toEqual(["restarted"]);
  });
});

/** Eine Engine öffnet die Datei in ihrem Rahmen neu (cell-reopen.ts). */
describe("rejoin", () => {
  const rejoined = async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    const stop = channel.listen(at.listener);
    stop();
    channel.rejoin();
    at.events.length = 0;
    return { ...at, channel };
  };

  it("fängt mit einer neuen Verbindung an und verbindet die alte nicht wieder", async () => {
    const at = await rejoined();
    expect(at.opened).toHaveLength(2);
    expect(at.opened[0]?.closed).toBe(true);
    at.opened[0]?.onclose?.({ code: 1006 });
    at.retry();
    expect(at.opened).toHaveLength(2);
    at.receive(session(1));
    at.channel.listen(at.listener);
    expect(at.events).toEqual(["open"]);
    expect(at.told).toEqual([]);
  });

  it("fängt auch ohne Netz nur einmal an, wenn schon ein neuer Versuch ansteht", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    at.drop(1006);
    channel.rejoin();
    at.retry();
    expect(at.opened).toHaveLength(2);
    // Bricht auch die neue ab, geht es wie sonst weiter.
    at.drop(1006);
    at.retry();
    expect(at.opened).toHaveLength(3);
  });

  it("bringt der Engine nichts mehr aus der alten Verbindung", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    at.receive({ type: "license" });
    channel.rejoin();
    channel.listen(at.listener);
    expect(at.events).toEqual([]);
  });

  it("sagt es der Engine einmal, wenn die neue Verbindung nicht zustande kommt", async () => {
    const at = await rejoined();
    at.channel.listen(at.listener);
    for (let failed = 0; failed < 3; failed += 1) {
      at.drop(1006);
      at.retry();
    }
    expect(at.events).toEqual(["lost"]);
    at.receive(session(1));
    expect(at.events).toEqual(["lost", "open"]);
  });

  it("sagt es auch, wenn das Netz schon vorher weg war", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    for (let failed = 0; failed < 3; failed += 1) {
      at.drop(1006);
      at.retry();
    }
    channel.rejoin();
    channel.listen(at.listener);
    at.drop(1006);
    expect(at.events).toEqual(["lost"]);
  });

  it("ist zu Ende, wenn das Relay sie nicht mehr hineinlässt", async () => {
    const at = await rejoined();
    at.channel.listen(at.listener);
    at.drop(4403);
    at.retry();
    expect(at.opened).toHaveLength(2);
    expect(at.events).toEqual(["restarted"]);
  });

  it("öffnet die Seite neu, wenn inzwischen eine andere Version gilt", async () => {
    const at = await rejoined();
    at.receive(session(2));
    expect(at.told).toEqual(["outdated"]);
  });

  it("tut nichts mehr, wenn die Seite verlassen ist", async () => {
    const at = setup();
    at.receive(session(1));
    const channel = await at.joining;
    channel.close();
    channel.rejoin();
    expect(at.opened).toHaveLength(1);
  });
});
