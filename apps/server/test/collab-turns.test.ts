import { Hono } from "hono";
import type { UpgradeWebSocket, WSEvents } from "hono/ws";
import { describe, expect, it, vi } from "vitest";
import type { Hub } from "../src/collab/hub";
import { collabRoutes } from "../src/collab/routes";
import { createTurns, MAX_WAITING } from "../src/collab/turns";
import type { AuthEnv } from "../src/session/context";

/** Ein Hub, dessen Nachrichten je `cost` ms rechnen; er merkt sich, wer wann an der Reihe war. */
const busyHub = (cost: number) => {
  const seen: string[] = [];
  const work = (entry: string) => {
    const end = performance.now() + cost;
    while (performance.now() < end);
    seen.push(entry);
  };
  let opened = 0;
  const hub = {
    open: async (_file: string, user: { id: string }) => `${user.id}-${opened++}`,
    message: (id: string, data: { type: string }) => work(`${id} ${data.type}`),
    close: (id: string) => void seen.push(`${id} close`),
  } as unknown as Hub;
  return { hub, seen };
};

/** Die Route ohne Netz: `join` gibt die Ereignisse eines WebSockets, wie Bun sie aufruft. */
const route = (hub: Hub) => {
  const sockets: WSEvents[] = [];
  const upgradeWebSocket = ((create: (c: unknown) => WSEvents) =>
    async (c: { text: (s: string) => Response }) => {
      sockets.push(create(c));
      return c.text("");
    }) as unknown as UpgradeWebSocket;
  const app = new Hono<AuthEnv>()
    .use(async (c, next) => {
      const id = c.req.header("x-user") ?? "";
      c.set("user", { id, name: id } as AuthEnv["Variables"]["user"]);
      await next();
    })
    .route("/", collabRoutes({ hub, upgradeWebSocket }));
  return async (user: string) => {
    await app.request(`/collab/${crypto.randomUUID()}`, { headers: { "x-user": user } });
    const events = sockets.at(-1) as WSEvents;
    const closed: number[] = [];
    const ws = { send: () => {}, close: (code: number) => closed.push(code) } as never;
    events.onOpen?.({} as Event, ws);
    const say = (type: string, more = "") =>
      events.onMessage?.({ data: JSON.stringify({ type, more }) } as MessageEvent, ws);
    return { say, closed, hangUp: () => events.onClose?.({} as CloseEvent, ws) };
  };
};

/** Alle Dateien teilen sich einen Prozess: Wer ihn auslastet, soll nur sich selbst aufhalten. */
describe("someone whose messages keep the server busy", () => {
  it("does not make the others wait until all of them are done", async () => {
    const { hub, seen } = busyHub(20);
    const join = route(hub);
    const [first, second, ben] = [await join("anna"), await join("anna"), await join("ben")];
    for (let i = 0; i < 60; i++) for (const tab of [first, second]) tab.say("getLock");
    ben.say("saveChanges");
    await expect.poll(() => seen, { timeout: 60_000 }).toContain("ben-2 saveChanges");
    expect(seen.filter((entry) => entry.startsWith("anna")).length).toBeLessThan(120);
  }, 90_000);

  it("loses nothing: every message counts, in order, and the end of the connection last", async () => {
    const { hub, seen } = busyHub(300);
    const anna = await route(hub)("anna");
    const types = Array.from({ length: 6 }, (_, index) => `m${index}`);
    for (const type of types) anna.say(type);
    anna.hangUp();
    await expect.poll(() => seen, { timeout: 60_000 }).toContain("anna-0 close");
    expect(seen).toEqual([...types, "close"].map((entry) => `anna-0 ${entry}`));
    expect(anna.closed).toEqual([]);
  }, 90_000);
});

/** Dasselbe mit einer Uhr, die nur beim Rechnen und Warten läuft. */
describe("the turns of an account", () => {
  const setup = () => {
    const clock = { ms: 0 };
    const sleeps: number[] = [];
    const take = createTurns({
      now: () => clock.ms,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock.ms += ms;
      },
    });
    const works = (cost: number) => () => {
      clock.ms += cost;
    };
    return { clock, sleeps, take, works };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("are a quarter of the time at most, over a longer while", async () => {
    const { clock, take, works } = setup();
    for (let i = 0; i < 500; i++) take({ account: "anna", connectionId: "a", size: 1, work: works(100) });
    await settle();
    expect(clock.ms).toBeGreaterThan(4 * 500 * 100 - 5_000);
  });

  it("never wait for someone who edits: hours of messages, each longer than they really take", async () => {
    const { clock, sleeps, take, works } = setup();
    for (let i = 0; i < 5_000; i++) {
      take({ account: "anna", connectionId: "a", size: 500, work: works(5) });
      await Promise.resolve();
      if (i % 10 === 0) await settle();
      clock.ms += 40;
    }
    // Ein sehr langer Text, ganz markiert, dazu ein großes Einfügen.
    take({ account: "anna", connectionId: "a", size: 8_000_000, work: works(900) });
    await settle();
    expect(sleeps).toEqual([]);
  });

  it("keep the order in which they came, also after a reconnect: the old connection first", async () => {
    const wakes: Array<() => void> = [];
    const clock = { ms: 0 };
    const take = createTurns({
      now: () => clock.ms,
      sleep: (ms) => new Promise((resolve) => wakes.push(() => resolve(void (clock.ms += ms)))),
    });
    const done: string[] = [];
    const add = (connectionId: string, name: string, cost: number) =>
      take({
        account: "anna",
        connectionId,
        size: 1,
        work: () => {
          clock.ms += cost;
          done.push(name);
        },
      });
    add("old", "paste", 2_000);
    await settle();
    // Die Engine nimmt etwas zurück, die Verbindung reißt ab, und sie meldet sich auf einer neuen wieder an.
    add("old", "undo", 1);
    add("new", "auth", 1);
    await settle();
    // Welcher Timer zuerst abläuft, ist Zufall: Hier ist es immer der jüngste.
    while (wakes.length > 0) {
      wakes.pop()?.();
      await settle();
    }
    expect(done).toEqual(["paste", "undo", "auth"]);
  });

  it("take no more once too much is waiting, but still the end of the connection", async () => {
    const { take, works } = setup();
    const done: string[] = [];
    const add = (size: number, name: string) =>
      take({ account: "anna", connectionId: "a", size, work: () => void done.push(name) });
    expect(add(MAX_WAITING, "first")).toBe(true);
    expect(add(1, "second")).toBe(false);
    expect(add(0, "end")).toBe(true);
    expect(take({ account: "ben", connectionId: "b", size: 1, work: works(1) })).toBe(true);
    await settle();
    expect(done).toEqual(["first", "end"]);
    expect(add(1, "later")).toBe(true);
  });

  it("go on after a message that failed", async () => {
    const { take } = setup();
    const done: string[] = [];
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    take({
      account: "anna",
      connectionId: "a",
      size: 1,
      work: () => {
        throw new Error("broken");
      },
    });
    take({ account: "anna", connectionId: "a", size: 1, work: () => void done.push("next") });
    await settle();
    quiet.mockRestore();
    expect(done).toEqual(["next"]);
  });
});
