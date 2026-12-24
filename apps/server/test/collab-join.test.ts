import { describe, expect, it } from "vitest";
import { createHub, type FileAccess } from "../src/collab/hub";
import { JOIN_WAIT_MS } from "../src/collab/joining";
import { ENGINE_CLOSE, SOCKET_CLOSE } from "../src/collab/limits";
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
  const hub = createHub({
    access: async (_file, user) => ({ version: 3, role: roles.get(user) ?? "edit" }),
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
  const waits = () => timers.filter(({ ms, cancelled }) => ms === JOIN_WAIT_MS && !cancelled);
  return { hub, join, roles, waits };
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

  it("wartet nicht, wenn der Erste nichts zurücknehmen kann", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    expect(ben.types()).toContain("auth"); // noch keine Änderung
    hub.message(ben.id, change(["b1"]));
    hub.close(ben.id);
    expect((await join("carla")).types()).toContain("auth"); // die letzte ist nicht von Anna
    expect(anna.closed).toEqual([]);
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
    const back = await join("ben", { sessionId: ben.id, lastOtherSaveTime: Date.now() });
    expect(back.types()).toContain("auth");
  });

  it("wartet mit, wenn schon jemand wartet, und beide kommen zusammen hinein", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1", "a2"]));
    const ben = await join("ben");
    const carla = await join("carla");
    expect(carla.types()).toEqual(["waitAuth"]);
    // Ein zweites `waitAuth: true` beantwortet Annas Engine sofort und ohne ihr Rückgängig
    // (docscoapi.js _onStartCoAuthoring), auch wenn ihre erste Antwort noch aussteht.
    expect(last(anna.heard, "connectState")).toMatchObject({ waitAuth: false });
    hub.message(anna.id, switched(0));
    for (const someone of [ben, carla]) expect(logOf(someone.heard)).toEqual([]);
    expect(hub.session(FILE)?.participants.map(({ id }) => id)).toEqual(["anna1", "ben2", "carla3"]);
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

  it("kommt nach einer Frist hinein, und wer nicht geantwortet hat, muss gehen", async () => {
    // Antwortete er später doch, striche er Änderungen, die Bens Kopie schon hat.
    const { hub, join, waits } = setup();
    const anna = await join("anna");
    hub.message(anna.id, change(["a1"]));
    const ben = await join("ben");
    waits()[0]?.run();
    expect(last(anna.heard, "drop")).toMatchObject({ code: ENGINE_CLOSE.drop });
    expect(anna.closed).toEqual([SOCKET_CLOSE.noAnswer]);
    expect(logOf(ben.heard)).toEqual(['"a1"']);
    hub.message(anna.id, switched(0));
    expect(hub.session(FILE)?.changes).toHaveLength(1);
    // Ihre Engine verbindet sich nach dem `drop` neu, bearbeitet aber nichts mehr: Käme sie zurück in
    // die Sitzung, wartete der Nächste wieder vergeblich auf sie.
    const back = await join("anna", { sessionId: anna.id, lastOtherSaveTime: Date.now() });
    expect(last(back.heard, "error")).toMatchObject({ code: RESTORE_CODE });
    expect(hub.session(FILE)?.participants.map(({ id }) => id)).toEqual(["ben2"]);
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
