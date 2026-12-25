import { describe, expect, it } from "vitest";
import { createHub, type FileAccess } from "../src/collab/hub";
import { JOIN_LIMIT_MS, JOIN_WAIT_MS } from "../src/collab/joining";
import { ENGINE_CLOSE } from "../src/collab/limits";
import { SAVE_LOCK_MS } from "../src/collab/save-lock";
import { RESTORE_CODE } from "../src/collab/session";

/*
 * Wer als Zweiter dazukommt, wartet, bis der Erste umgestellt hat (DocsCoServer.js endAuth,
 * checkEndAuthLock): Dessen Engine nimmt dabei ein Rückgängig zurück, das sie noch nicht gesendet hat
 * (sdkjs common/apiBase.js _unlockDocument).
 */

const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
type Message = Record<string, unknown>;

const setup = () => {
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  const roles = new Map<string, FileAccess["role"]>();
  const clock = { now: Date.now() };
  const newest = { version: 3 };
  const hub = createHub({
    access: async (_file, user) => ({ ...newest, role: roles.get(user) ?? "edit" }),
    now: () => clock.now,
    setTimer: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  /** Verbindet sich und meldet sich an, wie die Engine; `heard` ist, was danach kam. */
  const join = async (user: string, extra: Message = {}) => {
    const heard: Message[] = [];
    const closed: number[] = [];
    const id = (await hub.open(
      FILE,
      { id: user, name: user },
      (message) => heard.push(message),
      (code) => closed.push(code),
    )) as string;
    heard.splice(0);
    hub.message(id, { type: "auth", user: { id: user }, openCmd: { url: `blob:${user}` }, ...extra });
    return { id, heard, closed, types: () => heard.map(({ type }) => type) };
  };
  const running = (of: number) => timers.filter(({ ms, cancelled }) => ms === of && !cancelled);
  const waits = () => running(JOIN_WAIT_MS);
  const limits = () => running(JOIN_LIMIT_MS);
  return { hub, join, roles, waits, limits, clock, newest };
};

const change = (changes: string[], extra: Message = {}) => ({
  type: "saveChanges",
  changes: JSON.stringify(changes),
  startSaveChanges: true,
  endSaveChanges: true,
  ...extra,
});
/** Annas Engine hat umgestellt und nimmt dabei zurück, was ab `deleteIndex` steht. */
const switched = (deleteIndex: number) => ({
  type: "unLockDocument",
  isSave: false,
  unlock: true,
  deleteIndex,
});

const last = (heard: Message[], type: string) => heard.filter((message) => message.type === type).at(-1);
const logOf = (heard: Message[]) =>
  (last(heard, "authChanges")?.changes as Array<{ change: string }>)?.map(({ change }) => change);

describe("wer als Zweiter dazukommt", () => {
  it("bekommt das Protokoll erst, wenn der Erste umgestellt hat, schon gekürzt", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1", "a2"]));
    anna.heard.splice(0);

    const ben = await join("ben");
    expect(ben.types()).toEqual(["waitAuth"]);
    expect(last(anna.heard, "connectState")).toMatchObject({
      waitAuth: true,
      participants: [{ id: "anna1" }, { id: "ben2", connectionId: ben.id }],
    });

    hub.message(anna.id, switched(1));
    expect(logOf(ben.heard)).toEqual(['"a1"']);
    expect(ben.types().filter((type) => type !== "schreibzeug:saved")).toEqual([
      "waitAuth",
      "authChanges",
      "auth",
      "documentOpen",
    ]);
    expect(last(ben.heard, "auth")).toMatchObject({ indexUser: 2, sessionId: ben.id });
    expect(last(ben.heard, "documentOpen")).toMatchObject({ data: { data: { "Editor.bin": "blob:ben" } } });
    // Ab jetzt nimmt er teil.
    hub.message(anna.id, change(["a3"]));
    expect(ben.heard.at(-1)).toMatchObject({ type: "saveChanges", changesIndex: 2 });
  });

  it("wartet auch auf ein Speichern, das der Erste gerade sendet: Das sagt am Ende dasselbe", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    const ben = await join("ben");
    hub.message(anna.id, { ...change(["n1"], { deleteIndex: 0, unlock: true }), endSaveChanges: false });
    hub.message(anna.id, { type: "cursor", cursor: "x" });
    expect(ben.heard.some(({ type }) => type === "authChanges" || type === "saveChanges")).toBe(false);
    hub.message(anna.id, { ...change(["n2"], { deleteIndex: 0, unlock: true }), startSaveChanges: false });
    expect(logOf(ben.heard)).toEqual(['"n1"', '"n2"']);
  });

  it("wartet auch bei leerem Protokoll: Die erste Änderung kann noch unterwegs und schon zurückgenommen sein", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    expect(ben.types()).toEqual(["waitAuth"]);
    hub.message(anna.id, change(["a1"]));
    hub.message(anna.id, switched(0));
    expect(logOf(ben.heard)).toEqual([]);
  });

  it("wartet auch, wenn die letzte Änderung von jemandem ist, der gegangen ist", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.message(anna.id, switched(0));
    hub.message(ben.id, change(["b1"]));
    hub.close(ben.id);
    expect((await join("carla")).types()).toEqual(["waitAuth"]);
  });

  it("wartet nicht als Betrachter, als Wiederkehrer oder als Dritter", async () => {
    const { hub, join, roles } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    roles.set("vera", "view");
    expect((await join("vera")).types()).toContain("auth");
    const ben = await join("ben");
    hub.message(anna.id, switched(1));
    expect((await join("carla")).types()).toContain("auth");
    hub.close(ben.id);
    const lastOtherSaveTime = hub.session(FILE)?.changes.at(-1)?.time;
    const back = await join("ben", { sessionId: ben.id, lastOtherSaveTime });
    expect(back.types()).toContain("auth");
  });

  it("wartet mit, wenn schon jemand wartet, und beide kommen zusammen hinein", async () => {
    const { hub, join, roles } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1", "a2"]));
    const ben = await join("ben");
    const carla = await join("carla");
    expect(carla.types()).toEqual(["waitAuth"]);
    // Ein zweites `waitAuth: true` beantwortet Annas Engine sofort und ohne ihr Rückgängig
    // (docscoapi.js _onStartCoAuthoring), auch wenn ihre erste Antwort noch aussteht.
    expect(last(anna.heard, "connectState")).toMatchObject({ waitAuth: false });
    roles.set("vera", "view");
    const vera = await join("vera");
    hub.message(anna.id, switched(0));
    for (const someone of [ben, carla]) {
      expect(logOf(someone.heard)).toEqual([]);
      // Wie viel gespeichert ist, erfahren auch sie: Sonst speicherten sie gleich noch einmal.
      expect(last(someone.heard, "schreibzeug:saved")).toEqual({
        type: "schreibzeug:saved",
        index: 0,
        length: 0,
        cuts: 1,
      });
    }
    // Wer beim Warten dazukam, weiß jetzt auch von ihnen.
    expect(last(vera.heard, "connectState")).toMatchObject({
      participants: [{ id: "anna1" }, { id: "vera4" }, { id: "ben2" }, { id: "carla3" }],
    });
    expect(hub.session(FILE)?.waiting).toEqual([]);
  });

  it("wartet auch neben einem Wiederkehrer mit, solange der Erste noch erwartet wird", async () => {
    const { hub, join } = setup();
    const carla = await join("carla");
    hub.close(carla.id);
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    await join("ben");
    // Carla kommt mit dem Stand von a1 zurück: Jetzt bearbeiten zwei, aber Anna hat noch nicht umgestellt.
    const seen = hub.session(FILE)?.changes[0]?.time;
    const back = await join("carla", { sessionId: carla.id, lastOtherSaveTime: seen });
    expect(back.types()).toContain("auth");
    const dora = await join("dora");
    expect(dora.types()).toEqual(["waitAuth"]);
    hub.message(anna.id, switched(1));
    expect(logOf(dora.heard)).toEqual(['"a1"']);
  });

  it("wartet länger, solange der Erste sein Speichern in Teilen schickt (DocsCoServer setLockDocumentTimer)", async () => {
    const { hub, join, waits } = setup();
    const anna = await join("anna");
    await join("ben");
    const [first] = waits();
    hub.message(anna.id, { ...change(["a1"]), endSaveChanges: false });
    expect(waits()).toHaveLength(1);
    expect(waits()[0]).not.toBe(first);
  });

  it("wartet auf die neue Verbindung, wenn der Erste seine verliert und zurückkommt", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    const ben = await join("ben");
    const back = await join("anna", { sessionId: anna.id, lastOtherSaveTime: 0 });
    hub.close(anna.id); // der Server merkt erst jetzt, dass die alte weg ist
    expect(ben.types()).toEqual(["waitAuth"]);
    // Von Ben erfährt ihre Engine erst nach dem `auth`: Stünde er darin, stellte sie um, ohne
    // zurückzunehmen, was noch aussteht (docscoapi.js _onAuthParticipantsChanged).
    expect(last(back.heard, "auth")).toMatchObject({ participants: [{ id: "anna1" }] });
    expect(back.types().slice(0, 2)).toEqual(["auth", "connectState"]);
    expect(last(back.heard, "connectState")).toMatchObject({
      waitAuth: true,
      participants: [{ id: "anna1" }, { id: "ben2" }],
    });
    hub.message(back.id, switched(0));
    expect(logOf(ben.heard)).toEqual([]);
  });

  it("lässt den Ersten umstellen, wenn der erst zurückkommt, nachdem der Zweite schon drin ist", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    hub.close(anna.id);
    const ben = await join("ben");
    expect(logOf(ben.heard)).toEqual(['"a1"']);
    const back = await join("anna", { sessionId: anna.id, lastOtherSaveTime: 0 });
    expect(last(back.heard, "connectState")).toMatchObject({ waitAuth: true });
    hub.message(ben.id, change(["b1"]));
    expect(back.types()).not.toContain("saveChanges");
    hub.message(back.id, switched(0)); // vor dem Abriss zurückgenommen, aber nie gesendet
    expect(last(back.heard, "drop")).toBeDefined();
    expect(hub.session(FILE)?.changes).toHaveLength(2);
  });

  it("kommt hinein, wenn der Erste geht", async () => {
    const { hub, join, waits } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    const ben = await join("ben");
    expect(waits()).toHaveLength(1);
    hub.close(anna.id);
    expect(logOf(ben.heard)).toEqual(['"a1"']);
    expect(waits()).toHaveLength(0);
  });

  describe("nach der Frist", () => {
    /** Anna hat a1 und a2 gesendet und antwortet nicht; Ben kam nach der Frist hinein und schrieb b1. */
    const overdue = async () => {
      const { hub, join, waits, newest } = setup();
      const anna = await join("anna");
      hub.message(anna.id, change(["a1", "a2"]));
      const ben = await join("ben");
      waits()[0]?.run();
      expect(logOf(ben.heard)).toEqual(['"a1"', '"a2"']);
      hub.message(ben.id, change(["b1"]));
      hub.message(ben.id, { type: "getLock", block: ["p1"] });
      // Bekäme Annas Engine b1 vor ihrer Antwort, zählte sie ihr `deleteIndex` ab dem neuen Ende
      // (docscoapi.js _updateChanges setzt `changesIndex`), und niemand sähe, was sie zurücknimmt.
      expect(anna.types()).not.toContain("saveChanges");
      expect(anna.types()).not.toContain("getLock");
      const log = () => hub.session(FILE)?.changes.map((entry) => JSON.parse(entry.change));
      const people = () => hub.session(FILE)?.participants.map(({ id }) => id);
      return { hub, join, anna, ben, log, people, newest };
    };

    it("kommt der Zweite hinein, und der Erste bleibt, wenn er nichts zurücknimmt", async () => {
      const { hub, join, anna, log, people } = await overdue();
      // Seine Engine rechnet noch ohne Bens Änderung: Ihr `deleteIndex` ist die Länge, die sie kennt.
      hub.message(anna.id, switched(2));
      // Jetzt holt sie nach, was die anderen inzwischen getan haben.
      expect(last(anna.heard, "saveChanges")).toMatchObject({
        changes: [{ change: '"b1"' }],
        changesIndex: 3,
        syncChangesIndex: 3,
      });
      expect(last(anna.heard, "getLock")).toMatchObject({ locks: { p1: { user: "ben2" } } });
      expect(last(anna.heard, "connectState")).toMatchObject({
        participants: [{ id: "anna1" }, { id: "ben2" }],
      });
      hub.message(anna.id, change(["a3"]));
      expect(log()).toEqual(["a1", "a2", "b1", "a3"]);
      expect(people()).toEqual(["anna1", "ben2"]);
      hub.message((await join("carla")).id, change(["c1"]));
      expect(anna.heard.at(-1)).toMatchObject({ type: "saveChanges", changesIndex: 5 });
      expect(last(anna.heard, "drop")).toBeUndefined();
    });

    it("streicht der Erste mit einem leeren Speichern nichts, was andere geschrieben haben", async () => {
      // So antwortet eine Engine, die gerade speicherte und nichts zu senden hatte (CollaborativeEditing.js).
      const { hub, anna, log } = await overdue();
      hub.message(anna.id, change([], { deleteIndex: 2, unlock: true }));
      expect(log()).toEqual(["a1", "a2", "b1"]);
      expect(last(anna.heard, "drop")).toBeUndefined();
      expect(last(anna.heard, "saveChanges")?.changes).toHaveLength(1);
    });

    it("darf der Erste in Teilen speichern: Nur der erste kürzt, die anderen wiederholen `deleteIndex`", async () => {
      const { hub, join, waits } = setup();
      const anna = await join("anna");
      hub.message(anna.id, change(["a1"]));
      await join("ben");
      waits()[0]?.run();
      hub.message(anna.id, change(["p1"], { deleteIndex: 1, endSaveChanges: false }));
      hub.message(anna.id, change(["p2"], { deleteIndex: 1, startSaveChanges: false, unlock: true }));
      expect(last(anna.heard, "drop")).toBeUndefined();
      expect(hub.session(FILE)?.changes).toHaveLength(3);
    });

    it("steht der Erste nur einmal als verspätet da, auch wenn der Nächste wieder auf ihn wartet", async () => {
      const { hub, join, waits } = setup();
      const anna = await join("anna");
      hub.message(anna.id, change(["a1"]));
      const ben = await join("ben");
      waits()[0]?.run();
      hub.close(ben.id);
      const carla = await join("carla");
      expect(carla.types()).toEqual(["waitAuth"]);
      waits()[0]?.run();
      expect(carla.types()).toContain("auth");
      expect(hub.session(FILE)?.overdue).toHaveLength(1);
      hub.message(anna.id, switched(1));
      expect(hub.session(FILE)?.overdue).toEqual([]);
    });

    it("darf der Erste vor seiner Antwort noch speichern, solange niemand sonst geschrieben hat", async () => {
      const { hub, join, waits } = setup();
      const anna = await join("anna");
      const ben = await join("ben");
      waits()[0]?.run();
      hub.message(anna.id, change(["a1"], { deleteIndex: 0 }));
      expect(last(ben.heard, "saveChanges")).toMatchObject({ changesIndex: 1 });
      hub.message(ben.id, change(["b1"]));
      hub.message(anna.id, switched(1));
      expect(last(anna.heard, "drop")).toBeUndefined();
      expect(last(anna.heard, "saveChanges")?.changes).toHaveLength(1); // nur b1
    });

    it.each([
      ["ganz", { deleteIndex: 2 }],
      ["ohne `deleteIndex`", { deleteIndex: null }],
      ["mit einem weiteren Teil", { startSaveChanges: false }],
    ])("muss er gehen, wenn er Eigenes %s hinter Änderungen anderer hängt", async (_how, extra) => {
      // Seine Kopie hätte es vor ihnen: Die Reihenfolge wäre nicht mehr überall gleich (#380).
      const { hub, anna, log } = await overdue();
      hub.message(anna.id, change(["a3"], extra));
      expect(last(anna.heard, "drop")).toBeDefined();
      expect(log()).toEqual(["a1", "a2", "b1"]);
    });

    it.each([
      ["beim Umstellen", switched(1)],
      ["mit einem Speichern", change(["n1"], { deleteIndex: 1, unlock: true })],
      [
        "mit einem Speichern, dessen Anfang nicht `true` heißt",
        change([], { deleteIndex: 1, startSaveChanges: 1 }),
      ],
    ])(
      "muss der Erste gehen, wenn er %s etwas zurücknimmt, das andere schon haben",
      async (_when, answer) => {
        const { hub, join, anna, ben, log, people } = await overdue();
        hub.message(anna.id, answer);
        expect(last(anna.heard, "drop")).toMatchObject({ code: ENGINE_CLOSE.drop });
        expect(log()).toEqual(["a1", "a2", "b1"]);
        expect(people()).toEqual(["ben2"]);
        expect(last(ben.heard, "connectState")).toMatchObject({ participants: [{ id: "ben2" }] });
        // Seine Engine verbindet sich nach dem `drop` neu, bearbeitet aber nichts mehr.
        const back = await join("anna", { sessionId: anna.id, lastOtherSaveTime: Date.now() });
        expect(last(back.heard, "error")).toMatchObject({ code: RESTORE_CODE });
      },
    );

    it("kommt er nicht zurück, wenn er geht, ohne nachgeholt zu haben, was andere schrieben", async () => {
      const { hub, join, anna } = await overdue();
      const seen = hub.session(FILE)?.changes.at(-1)?.time; // auch wenn er es behauptet
      hub.close(anna.id);
      const back = await join("anna", { sessionId: anna.id, lastOtherSaveTime: seen });
      expect(last(back.heard, "error")).toMatchObject({ code: RESTORE_CODE });
    });

    it("kommt er auch nicht in die nächste Sitzung zurück, wenn diese ganz gespeichert endet", async () => {
      const { hub, join, anna, ben, newest } = await overdue();
      hub.close(anna.id);
      newest.version = 4;
      hub.stored(FILE, 4, { baseVersion: 3, index: 3, cuts: 0, member: ben.id });
      hub.close(ben.id);
      expect(hub.session(FILE)).toBeUndefined();
      const back = await join("anna", { sessionId: anna.id });
      expect(last(back.heard, "error")).toMatchObject({ code: RESTORE_CODE });
    });

    it("nimmt er seine Speichersperre nicht mit: Nach ihrer Zeit speichern die anderen (save-lock.ts)", async () => {
      const { hub, join, waits, clock } = setup();
      const anna = await join("anna");
      hub.message(anna.id, { type: "isSaveLock" });
      const ben = await join("ben");
      waits()[0]?.run();
      const benMustWait = () => {
        hub.message(ben.id, { type: "isSaveLock" });
        return last(ben.heard, "saveLock")?.saveLock;
      };
      expect(benMustWait()).toBe(true);
      clock.now += SAVE_LOCK_MS;
      expect(benMustWait()).toBe(false);
      hub.message(ben.id, change(["b1"]));
      hub.message(anna.id, change(["a1"], { deleteIndex: 0, unlock: true }));
      expect(last(anna.heard, "drop")).toBeDefined();
      expect(hub.session(FILE)?.changes.map((entry) => JSON.parse(entry.change))).toEqual(["b1"]);
      expect(benMustWait()).toBe(false);
    });

    it("legt das Relay nichts für ihn zurück, wie lange er auch schweigt: Es zählt nur das Protokoll", async () => {
      const { hub, anna, ben } = await overdue();
      const before = hub.session(FILE)?.overdue;
      const heard = anna.heard.length;
      for (let i = 0; i < 2_000; i++) {
        hub.message(ben.id, change([`b${i}`]));
        hub.message(ben.id, { type: "cursor", cursor: `${i}` });
      }
      expect(anna.heard).toHaveLength(heard);
      expect(hub.session(FILE)?.overdue).toEqual(before); // eine Stelle im Protokoll, keine Nachrichten
      // Das Versäumte kommt aus dem Protokoll, das seine eigene Obergrenze hat (limits.ts LOG_LIMITS).
      const log = hub.session(FILE)?.changes ?? [];
      hub.message(anna.id, switched(2));
      const caughtUp = last(anna.heard, "saveChanges")?.changes as unknown[];
      expect(caughtUp).toHaveLength(2_001);
      expect(caughtUp.every((entry, i) => entry === log[i + 2])).toBe(true);
      expect(hub.session(FILE)?.overdue).toEqual([]);
    });

    it("erfährt er mit seiner Antwort auch, wer inzwischen dazukam", async () => {
      const { hub, join, anna } = await overdue();
      await join("carla");
      hub.message(anna.id, switched(2));
      expect(last(anna.heard, "connectState")).toMatchObject({
        participants: [{ id: "anna1" }, { id: "ben2" }, { id: "carla3" }],
      });
    });

    it("zählt die Kopie dessen, der so geht, nur bis zur ersten Änderung eines anderen", async () => {
      const { hub, anna, ben } = await overdue();
      hub.close(anna.id);
      hub.close(ben.id);
      hub.stored(FILE, 4, { baseVersion: 3, index: 3, cuts: 0, member: anna.id });
      expect(hub.session(FILE)?.savedIndex).toBe(2);
    });

    it("zählt die Kopie eines Weggeschickten nicht als ganzes Protokoll: Ihr fehlt, was er zurücknahm", async () => {
      const { hub, join, waits } = setup();
      const anna = await join("anna");
      hub.message(anna.id, change(["a1", "a2"]));
      await join("ben");
      waits()[0]?.run();
      hub.message(anna.id, switched(1));
      expect(last(anna.heard, "drop")).toBeDefined();
      const save = { baseVersion: 3, index: 2, cuts: 0, member: anna.id };
      expect(hub.begin(FILE, save)).toBe(false);
      expect(hub.session(FILE)?.savedIndex).toBe(0);
    });

    it("kommt ein Weggeschickter auch nach einem früheren Abriss nicht zurück", async () => {
      const { hub, join, waits } = setup();
      const anna = await join("anna");
      hub.message(anna.id, change(["a1", "a2"]));
      hub.close(anna.id);
      const back = await join("anna", { sessionId: anna.id });
      await join("ben");
      waits()[0]?.run();
      hub.message(back.id, switched(1));
      expect(last(back.heard, "drop")).toBeDefined();
      const again = await join("anna", { sessionId: anna.id });
      expect(last(again.heard, "error")).toMatchObject({ code: RESTORE_CODE });
      // Auch jetzt fehlt ihrer Kopie a2, obwohl sie bei der Rückkehr noch alles hatte.
      hub.stored(FILE, 4, { baseVersion: 3, index: 2, cuts: 0, member: back.id });
      expect(hub.session(FILE)?.savedIndex).toBe(0);
    });

    it("gilt nach seiner Antwort wieder jede Kürzung wie sonst", async () => {
      const { hub, anna, ben, log } = await overdue();
      hub.message(anna.id, switched(2));
      hub.close(ben.id);
      hub.message(anna.id, change(["a3"]));
      hub.message(anna.id, change([], { deleteIndex: 3 }));
      expect(log()).toEqual(["a1", "a2", "b1"]);
    });
  });

  it("belegt beim Warten kaum Speicher, auch mit einer riesigen Adresse für die eigene Kopie", async () => {
    const { hub, join } = setup();
    await join("anna");
    await join("ben", { openCmd: { url: `blob:${"x".repeat(1_000_000)}` } });
    expect(hub.session(FILE)?.waiting).toHaveLength(1);
    expect(JSON.stringify(hub.session(FILE)).length).toBeLessThan(10_000);
  });

  it("lässt den Ersten weiterarbeiten, wenn der Wartende geht", async () => {
    const { hub, join, waits } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    const ben = await join("ben");
    hub.close(ben.id);
    expect(waits()).toHaveLength(0);
    expect(last(anna.heard, "connectState")).toMatchObject({ participants: [{ id: "anna1" }] });
    hub.message(anna.id, change(["a2"]));
    expect(hub.session(FILE)?.changes).toHaveLength(2);
    // Der Nächste wartet wieder und bekommt einen neuen Index.
    const carla = await join("carla");
    expect(carla.types()).toEqual(["waitAuth"]);
    hub.message(anna.id, switched(2));
    expect(last(carla.heard, "auth")).toMatchObject({ indexUser: 3 });
  });
});

describe("wer sich auf derselben Verbindung noch einmal neu anmeldet", () => {
  const AGAIN = { type: "auth", user: { id: "anna" } };

  it("wartet nicht auf sich selbst", async () => {
    const { hub, join, waits } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    anna.heard.splice(0);
    hub.message(anna.id, AGAIN);
    expect(logOf(anna.heard)).toEqual(['"a1"']);
    expect(waits()).toHaveLength(0);
    expect(hub.session(FILE)?.participants).toMatchObject([{ id: "anna2", connectionId: anna.id }]);
  });

  it("lässt hinein, wer auf ihn wartet: Seine Kopie ist jetzt so neu wie deren", async () => {
    const { hub, join, waits } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    const ben = await join("ben");
    expect(ben.types()).toEqual(["waitAuth"]);
    hub.message(anna.id, AGAIN);
    expect(logOf(ben.heard)).toEqual(['"a1"']);
    expect(waits()).toHaveLength(0);
  });

  it("gibt dabei seine Sperren zurück", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.message(anna.id, switched(0));
    hub.message(anna.id, { type: "getLock", block: ["p1"] });
    hub.message(anna.id, AGAIN);
    expect(last(ben.heard, "releaseLock")).toMatchObject({ locks: [{ block: "p1", user: "anna1" }] });
  });

  it("wartet nur einmal, wie oft er sich auch anmeldet", async () => {
    const { hub, join } = setup();
    await join("anna");
    const ben = await join("ben");
    for (let n = 0; n < 20; n++) hub.message(ben.id, { type: "auth", user: { id: "ben" } });
    expect(hub.session(FILE)?.waiting).toHaveLength(1);
  });
});

describe("wer nach einem Abriss zurückkommt, während jemand auf ihn wartet", () => {
  /** Anna verliert zweimal die Verbindung, beim zweiten Mal merkt es der Server nicht. Ben wartet. */
  const twice = async (extra: Message = {}) => {
    const { hub, join, waits } = setup();
    const first = await join("anna");
    hub.message(first.id, change(["a1", "a2"]));
    hub.close(first.id);
    await join("anna", { sessionId: first.id });
    const ben = await join("ben");
    // Die Engine nennt immer ihre erste Kennung (docscoapi.js _onAuth setzt `_id` nur beim ersten Mal).
    const anna = await join("anna", { sessionId: first.id, ...extra });
    return { hub, anna, ben, waits };
  };

  it.each([2, 1])("lässt ihn auch beim zweiten Mal gleich hinein, mit `deleteIndex` %i", async (index) => {
    const { hub, anna, ben, waits } = await twice();
    hub.message(anna.id, switched(index));
    expect(last(anna.heard, "drop")).toBeUndefined();
    expect(logOf(ben.heard)).toEqual(['"a1"', '"a2"'].slice(0, index));
    expect(waits()).toHaveLength(0);
    expect(hub.session(FILE)?.overdue).toEqual([]);
  });

  it("lässt ihn sofort hinein, wenn der andere nur noch ansehen darf: Dessen Engine stellt nicht um", async () => {
    const { ben, waits } = await twice({ mode: "view" });
    expect(logOf(ben.heard)).toEqual(['"a1"', '"a2"']);
    expect(waits()).toHaveLength(0);
  });

  it("nennt ihm im `auth` die Betrachter gleich: Sie ändern nichts am gemeinsamen Bearbeiten", async () => {
    const { join, roles } = setup();
    const anna = await join("anna");
    roles.set("vera", "view");
    await join("vera");
    await join("ben");
    const back = await join("anna", { sessionId: anna.id });
    expect(last(back.heard, "auth")?.participants).toMatchObject([{ id: "vera2" }, { id: "anna1" }]);
  });

  it("nennt ihm die anderen erst nach dem `auth`: Sonst stellte seine Engine stumm um", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.message(anna.id, switched(0));
    hub.close(anna.id);
    const back = await join("anna", { sessionId: anna.id });
    expect(last(back.heard, "auth")?.participants).toMatchObject([{ id: "anna1" }]);
    expect(last(back.heard, "connectState")).toMatchObject({
      waitAuth: true,
      participants: [{ id: "ben2", connectionId: ben.id }, { id: "anna1" }],
    });
  });
});

it("wartet höchstens JOIN_LIMIT_MS, auch wenn der Erste immer weiter Teile sendet", async () => {
  const { hub, join, waits, limits } = setup();
  const anna = await join("anna");
  const ben = await join("ben");
  for (let n = 0; n < 10; n++) hub.message(anna.id, { ...change([]), endSaveChanges: false });
  expect(limits()).toHaveLength(1);
  limits()[0]?.run();
  expect(last(ben.heard, "auth")).toBeDefined();
  expect(waits()).toHaveLength(0);
});

it("verlängert die Obergrenze auch nicht, wenn der Erste immer wieder die Verbindung verliert", async () => {
  const { join, limits } = setup();
  const anna = await join("anna");
  const ben = await join("ben");
  const [limit] = limits();
  for (let n = 0; n < 3; n++) await join("anna", { sessionId: anna.id });
  expect(limits()).toEqual([limit]);
  limit?.run();
  expect(last(ben.heard, "auth")).toBeDefined();
});
