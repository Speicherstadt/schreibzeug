import { describe, expect, it } from "vitest";
import { createHub, type FileAccess } from "../src/collab/hub";
import { letIn } from "./switching";

/**
 * Der Kopf des Editors zeigt, wer nur ansieht (#151), nach `view` in der Teilnehmerliste. Wer dort so steht,
 * von dem nimmt das Relay keine Änderungen an.
 */
const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
const save = {
  type: "saveChanges",
  changes: JSON.stringify(["x"]),
  startSaveChanges: true,
  endSaveChanges: true,
};

const setup = () => {
  const roles: Record<string, FileAccess["role"]> = { anna: "owner", ben: "edit" };
  const hub = createHub({ access: async (_file, user) => ({ version: 1, role: roles[user] ?? "view" }) });
  const join = async (user: string, more: Record<string, unknown> = {}) => {
    const messages: Array<Record<string, unknown>> = [];
    const id = (await hub.open(FILE, { id: user, name: user }, (m) => messages.push(m))) as string;
    hub.message(id, { type: "auth", user: { id: user }, ...more });
    letIn(hub, FILE);
    return { id, messages };
  };
  return { hub, join };
};

const shownAs = (messages: Array<Record<string, unknown>>, user: string) => {
  const state = messages.findLast(({ type }) => type === "connectState");
  const participants = (state?.participants ?? []) as Array<Record<string, unknown>>;
  return participants.filter(({ idOriginal }) => idOriginal === user).map(({ view }) => view);
};

describe("wer in der Sitzung als „nur ansehen“ steht", () => {
  it("ändert nichts, unabhängig von der Rolle des Kontos", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben", { mode: "view" });
    expect(shownAs(anna.messages, "ben")).toEqual([true]);

    hub.message(ben.id, save);
    expect(hub.session(FILE)?.changes).toEqual([]);
    expect(anna.messages.filter(({ type }) => type === "saveChanges")).toEqual([]);
  });

  it("gilt auch nach einer zweiten Anmeldung derselben Verbindung", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    hub.message(ben.id, { type: "auth", user: { id: "ben" }, mode: "view" });
    expect(shownAs(anna.messages, "ben")).toEqual([true]);

    hub.message(ben.id, save);
    expect(hub.session(FILE)?.changes).toEqual([]);
  });

  it.each([{ type: "getLock", block: ["p1"] }, { type: "isSaveLock" }, { type: "unSaveLock" }])(
    "bekommt auch auf $type keine Antwort",
    async (message) => {
      const { hub, join } = setup();
      const anna = await join("anna");
      const ben = await join("ben", { mode: "view" });
      const before = { session: hub.session(FILE), anna: anna.messages.length, ben: ben.messages.length };
      hub.message(ben.id, message);
      expect({ session: hub.session(FILE), anna: anna.messages.length, ben: ben.messages.length }).toEqual(
        before,
      );
    },
  );

  it("nimmt dem, der als Bearbeiter kommt, nichts", async () => {
    const { hub, join } = setup();
    const anna = await join("anna");
    const ben = await join("ben");
    expect(shownAs(anna.messages, "ben")).toEqual([false]);
    hub.message(ben.id, save);
    expect(hub.session(FILE)?.changes).toHaveLength(1);
  });
});
