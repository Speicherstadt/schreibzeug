import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { RESTORE_CODE } from "../src/collab/session";

/** Ein Undo, das andere schon haben, während jemand auf den ersten Bearbeiter wartet. */

/*
 * Wer schon bearbeitet, übergeht eine Kürzung (sdkjs word/api.js onChangesIndex) und behielte, was ein
 * anderer zurücknimmt. Nimmt eine Engine beim Umstellen Eigenes zurück, das andere schon haben, muss sie
 * das Dokument neu öffnen, auch wenn das Relay sie nicht als verspätet kennt (joining.ts `Overdue`).
 */

const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
type Message = Record<string, unknown>;

const setup = () => {
  const hub = createHub({
    access: async () => ({ version: 3, role: "edit" }),
    setTimer: () => () => {},
  });
  const join = async (user: string, extra: Message = {}) => {
    const heard: Message[] = [];
    const id = (await hub.open(FILE, { id: user, name: user }, (m) => heard.push(m))) as string;
    hub.message(id, { type: "auth", user: { id: user }, openCmd: { url: `blob:${user}` }, ...extra });
    return { id, heard };
  };
  const log = () => hub.session(FILE)?.changes.map(({ change }) => JSON.parse(change));
  return { hub, join, log };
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
const REOPEN = { type: "error", code: RESTORE_CODE };

describe("wer beim Umstellen Eigenes zurücknimmt, das andere Bearbeiter schon haben, öffnet neu", () => {
  /** Allein zurück, gilt Anna nicht als verspätet; Ben kommt danach mit einer Kopie, die a2 enthält. */
  const bothAway = async () => {
    const { hub, join, log } = setup();
    const anna = await join("anna");
    hub.message(anna.id, save(["a1", "a2"]));
    hub.close(anna.id);
    const ben = await join("ben");
    hub.close(ben.id);
    const back = await join("anna", { sessionId: anna.id });
    const seen = hub.session(FILE)?.changes.at(-1)?.time;
    const benBack = await join("ben", { sessionId: ben.id, lastOtherSaveTime: seen });
    hub.message(benBack.id, switched());
    hub.message(back.id, switched(1));
    return { hub, log, back };
  };

  it("wenn beide weg waren und er zuerst zurückkam", async () => {
    const { log, back } = await bothAway();
    expect(log()).toEqual(["a1", "a2"]);
    expect(last(back.heard, "error")).toMatchObject(REOPEN);
  });

  it("und seine Kopie gilt nicht als eine, die alles hält: Ihr fehlt, was er zurücknahm", async () => {
    const { hub, back } = await bothAway();
    hub.message(back.id, { type: "close" });
    // Sein Editor speichert den Rest noch einmal und zählt a2 dabei mit (editor-core session-progress.ts).
    const key = hub.session(FILE)?.key ?? "";
    expect(hub.begin(FILE, { baseVersion: 3, key, index: 2, cuts: 0, member: back.id })).toBe(false);
  });

  it("wenn jemand zurückkam, während sein Speichern unterwegs war", async () => {
    const { hub, join, log } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.message(anna.id, switched());
    hub.close(ben.id); // Anna bearbeitet wieder allein.
    const benBack = await join("ben", { sessionId: ben.id });
    hub.message(benBack.id, switched());
    hub.message(anna.id, save(["a1"])); // gesendet, bevor sie von Ben erfuhr
    hub.message(anna.id, switched(0));
    expect(log()).toEqual(["a1"]);
    expect(last(anna.heard, "error")).toMatchObject(REOPEN);
  });

  it("wenn seine Antwort noch jemandem galt, der schon wieder weg ist", async () => {
    // Kommt und geht Ben, während Annas Speichern unterwegs ist, sagt es am Ende `unlock`, ohne dass ihre
    // Engine umstellt (sdkjs common/apiBase.js onEndCoAuthoring): Carla kommt damit zu früh hinein.
    const { hub, join, log } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.close(ben.id);
    const carla = await join("carla");
    hub.message(anna.id, save(["a1"], { unlock: true }));
    expect(last(carla.heard, "authChanges")?.changes).toHaveLength(1);
    hub.message(anna.id, switched(0));
    expect(log()).toEqual(["a1"]);
    expect(last(anna.heard, "error")).toMatchObject(REOPEN);
  });
});

it("nimmt weiter zurück, was noch niemand sonst hat: Wer noch wartet, bekommt es gekürzt", async () => {
  const { hub, join, log } = setup();
  const anna = await join("anna");
  hub.message(anna.id, save(["a1", "a2"]));
  const ben = await join("ben");
  hub.message(anna.id, switched(1));
  expect(log()).toEqual(["a1"]);
  expect(last(anna.heard, "error")).toBeUndefined();
  expect(last(ben.heard, "authChanges")?.changes).toHaveLength(1);
});
