import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { JOIN_LIMIT_MS, JOIN_WAIT_MS } from "../src/collab/joining";
import { RESTORE_CODE } from "../src/collab/session";

/*
 * Buchführung über das Warten beim Beitritt (joining.ts): welche Frist läuft, wer als verspätet gilt und
 * wessen Antwort zählt. Den Ablauf selbst prüft collab-join.test.ts.
 */

const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
type Message = Record<string, unknown>;

const setup = () => {
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  const clock = { now: Date.now() };
  const hub = createHub({
    access: async () => ({ version: 3, role: "edit" }),
    now: () => ++clock.now,
    setTimer: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  const join = async (user: string, extra: Message = {}) => {
    const heard: Message[] = [];
    const id = (await hub.open(FILE, { id: user, name: user }, (m) => heard.push(m))) as string;
    hub.message(id, { type: "auth", user: { id: user }, openCmd: { url: `blob:${user}` }, ...extra });
    return { id, heard };
  };
  const running = (of: number) => timers.filter(({ ms, cancelled }) => ms === of && !cancelled);
  const expire = () => running(JOIN_WAIT_MS)[0]?.run();
  return { hub, join, running, expire };
};
const save = (changes: string[], extra: Message = {}) => ({
  type: "saveChanges",
  changes: JSON.stringify(changes),
  startSaveChanges: true,
  endSaveChanges: true,
  ...extra,
});
const switched = (deleteIndex: number | null = null) => ({
  type: "unLockDocument",
  isSave: false,
  unlock: true,
  deleteIndex,
});
const last = (heard: Message[], type: string) => heard.filter((m) => m.type === type).at(-1);

/** Anna antwortet nicht, Ben ist nach der Frist drin. */
const late = async () => {
  const all = setup();
  const anna = await all.join("anna");
  const ben = await all.join("ben");
  all.expire();
  return { ...all, anna, ben };
};

describe("Fristen", () => {
  it("beginnt die Frist neu, wenn der Erwartete mit neuer Verbindung zurückkommt", async () => {
    const { join, running } = setup();
    const anna = await join("anna");
    await join("ben");
    const [first] = running(JOIN_WAIT_MS);
    await join("anna", { sessionId: anna.id });
    expect(running(JOIN_WAIT_MS)).toHaveLength(1);
    expect(running(JOIN_WAIT_MS)[0]).not.toBe(first);
  });

  it("hält nach der Antwort auch die Obergrenze an", async () => {
    const { hub, join, running } = setup();
    const anna = await join("anna");
    await join("ben");
    expect(running(JOIN_LIMIT_MS)).toHaveLength(1);
    hub.message(anna.id, switched());
    expect(running(JOIN_LIMIT_MS)).toHaveLength(0);
  });
});

describe("wer verspätet ist", () => {
  it("geht auch, wenn er Eigenes zurücknimmt, das er erst nach der Frist sendete", async () => {
    const { hub, anna } = await late();
    hub.message(anna.id, save(["a1"]));
    hub.message(anna.id, switched(0));
    expect(last(anna.heard, "drop")).toBeDefined();
  });

  it("kommt nicht zurück, wenn ihm etwas fehlt, auch wenn seine alte Leitung noch offen scheint", async () => {
    const { hub, join, anna, ben } = await late();
    hub.message(ben.id, save(["b1"]));
    const seen = hub.session(FILE)?.changes.at(-1)?.time;
    const back = await join("anna", { sessionId: anna.id, lastOtherSaveTime: seen });
    expect(last(back.heard, "error")).toMatchObject({ code: RESTORE_CODE });
  });

  it("steht nach Abriss und Rückkehr nur einmal als verspätet da, und nach dem Gehen gar nicht", async () => {
    const { hub, join, anna } = await late();
    const back = await join("anna", { sessionId: anna.id });
    expect(hub.session(FILE)?.overdue.map(({ connectionId }) => connectionId)).toEqual([back.id]);
    hub.close(back.id);
    expect(hub.session(FILE)?.overdue).toEqual([]);
  });

  it("erfährt mit dem Nachgeholten, wie lang das Protokoll ist", async () => {
    const { hub, anna, ben } = await late();
    hub.message(ben.id, save(["b1"]));
    hub.message(anna.id, switched());
    expect(last(anna.heard, "schreibzeug:saved")).toMatchObject({ length: 1 });
  });

  it("bleibt es, wenn ein anderer Verspäteter antwortet", async () => {
    const { hub, join, anna, ben } = await late();
    const back = await join("ben", { sessionId: ben.id }); // auch Ben muss jetzt umstellen
    expect(hub.session(FILE)?.overdue).toHaveLength(2);
    hub.message(back.id, switched());
    expect(hub.session(FILE)?.overdue.map(({ connectionId }) => connectionId)).toEqual([anna.id]);
  });
});

describe("wer zurückkommt", () => {
  it("allein und bevor der Server den Abriss merkt, muss nicht umstellen: Seine Engine antwortete nie", async () => {
    // Der `connectState` nennte nur sie selbst; docscoapi.js _onConnectionStateChanged stellt dann nicht um.
    const { hub, join } = setup();
    const anna = await join("anna");
    const back = await join("anna", { sessionId: anna.id });
    expect(last(back.heard, "connectState")).toBeUndefined();
    expect(hub.session(FILE)?.overdue).toEqual([]);
  });

  it("lässt mit seiner Antwort nicht hinein, wer auf einen anderen wartet", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.message(anna.id, switched());
    hub.close(ben.id);
    const carla = await join("carla");
    const back = await join("ben", { sessionId: ben.id });
    hub.message(back.id, switched());
    expect(last(carla.heard, "auth")).toBeUndefined();
    hub.message(anna.id, switched());
    expect(last(carla.heard, "auth")).toBeDefined();
  });
});

it("Neue Anmeldung auf derselben Verbindung zu dritt: Die anderen erfahren, dass die Sperren frei sind", async () => {
  const { hub, join } = setup();
  const anna = await join("anna");
  const ben = await join("ben");
  hub.message(anna.id, switched());
  await join("carla");
  hub.message(anna.id, { type: "getLock", block: ["p1"] });
  hub.message(anna.id, { type: "auth", user: { id: "anna" } });
  expect(last(ben.heard, "releaseLock")).toMatchObject({ locks: [{ block: "p1", user: "anna1" }] });
});
