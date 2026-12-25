import { describe, expect, it } from "vitest";
import { MAX_LOCK_BYTES } from "../src/collab/limits";
import { createSession, type Incoming, receive, type Session } from "../src/collab/session";
import { switchAll } from "./switching";

const NOW = 1_800_000_000_000;
const send = (session: Session, who: string, data: Incoming) =>
  switchAll(receive(session, who, data, NOW), NOW);
const auth = (id: string, editorType: number): Incoming => ({
  type: "auth",
  user: { id, username: id },
  editorType,
});
const range = (guid: string, column: number) => ({
  guid,
  sheetId: "s1",
  type: 1,
  subType: null,
  rangeOrObjectId: { c1: column, r1: 0, c2: column, r2: 0 },
});
/** Knapp 2 MB, weniger als eine Nachricht haben darf (limits.ts MAX_MESSAGE_BYTES). */
const MANY = 20_000;
const many = <Block>(block: (index: number) => Block) =>
  Array.from({ length: MANY }, (_, index) => block(index));
const both = (editorType: number) =>
  send(
    send(createSession("file", 1, "key"), "a", auth("anna", editorType)).session,
    "b",
    auth("ben", editorType),
  ).session;

/** Alle Sitzungen teilen sich einen Prozess: Was hier lange rechnet, hält jeden an jeder Datei auf. */
describe("a question for very many locks", () => {
  it.each([
    ["under new keys", (index: number) => range(`b${index}`, MANY + index)],
    ["with one that is taken", (index: number) => range(index ? `b${index}` : "a0", MANY + index)],
  ])(
    "does not hold up the server, %s",
    (_name, block) => {
      const held = send(both(1), "a", { type: "getLock", block: many((index) => range(`a${index}`, index)) });
      const start = performance.now();
      const asked = send(held.session, "b", { type: "getLock", block: many(block) });
      expect(performance.now() - start).toBeLessThan(1_000);
      expect(Object.keys(asked.session.locks)).toHaveLength(MANY);
    },
    300_000,
  );

  it.each([
    ["granted", range("b0", 2 * MANY)],
    ["refused", range("b0", 0)],
  ])("is not told to everyone again with every other question, %s", (_name, block) => {
    const held = send(both(1), "a", { type: "getLock", block: many((index) => range(`a${index}`, index)) });
    const { out } = send(held.session, "b", { type: "getLock", block: [block] });
    expect(JSON.stringify(out).length).toBeLessThan(2_000);
  });

  it("is not told to everyone again when someone comes back with one of their own", () => {
    const held = send(both(0), "a", { type: "getLock", block: many((index) => `a${index}`) });
    const left = receive(held.session, "b", { type: "close" }, NOW).session;
    const { out } = send(left, "b2", { ...auth("ben", 0), sessionId: "b", block: ["b0"] });
    const news = out.filter(({ to, message }) => to === "others" && message.type === "getLock");
    expect(news.map(({ message }) => Object.keys(message.locks as object).slice(0, 2))).toEqual([["b0"]]);
  });

  it("is granted in a text, which compares nothing", () => {
    const held = send(both(0), "a", { type: "getLock", block: many((index) => `a${index}`) });
    const asked = send(held.session, "b", { type: "getLock", block: many((index) => `b${index}`) });
    expect(Object.keys(asked.session.locks)).toHaveLength(2 * MANY);
  });

  it.each([
    ["asked for one after the other", { type: "getLock" }],
    ["named when coming back", { ...auth("anna", 0), sessionId: "a" }],
  ])("does not fill the memory, %s", (_name, message) => {
    const asked = Array.from({ length: 10 }, (_, round) =>
      many((index) => `${round}-${index}-${"x".repeat(300)}`),
    );
    const session = asked.reduce((now, block) => send(now, "a", { ...message, block }).session, both(0));
    expect(JSON.stringify(session.locks).length).toBeLessThanOrEqual(MAX_LOCK_BYTES);
    expect(Object.keys(session.locks).length).toBeGreaterThanOrEqual(MANY);
  });

  it("is granted for every paragraph of a very long text", () => {
    const block = Array.from({ length: 100_000 }, (_, index) => `1_${index}`);
    const { session } = send(both(0), "a", { type: "getLock", block });
    expect(Object.keys(session.locks)).toHaveLength(100_000);
  });
});
