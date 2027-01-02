import { nodeSchema, sessionSaveHeaders } from "@schreibzeug/files-api";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createHub, type HubUser } from "../src/collab/hub";
import { startServer } from "./harness";
import { change } from "./journal-harness";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;

/** Ben hat die Datei offen und etwas geändert, was noch nicht gespeichert ist. */
const setup = async () => {
  let newest = 1;
  const hub = createHub({ access: async () => ({ version: newest, role: "owner" }) });
  const server = await startServer({ collab: { hub, upgradeWebSocket } });
  const cookie = await server.signUp("Anna");
  const form = new FormData();
  form.set("file", new File([bytesOf("x")], "vertrag.pdf"));
  const created = await server.app.request("/api/files", { method: "POST", body: form, headers: { cookie } });
  const { id } = nodeSchema.parse(await created.json());
  const messages: Array<Record<string, unknown>> = [];
  const user: HubUser = { id: "ben", name: "Ben" };
  const ben = (await hub.open(id, user, (message) => messages.push(message))) as string;
  hub.message(ben, { type: "auth", user: { id: user.id } });
  hub.message(ben, change(["b1"]));
  const session = (index: number, replaces = false) =>
    sessionSaveHeaders({
      baseVersion: 1,
      index,
      key: String(messages[0]?.key),
      cuts: 0,
      member: ben,
      replaces,
    });
  const answerOf = async (response: Response) => {
    const body = (await response.json()) as { version?: number; error?: { code: string } };
    newest = body.version ?? newest;
    return [response.status, body.error?.code ?? body.version];
  };
  const put = async (text: string, headers: Record<string, string> = {}) =>
    answerOf(
      await server.app.request(`/api/files/${id}/content`, {
        method: "PUT",
        body: bytesOf(text),
        headers: { cookie, ...headers },
      }),
    );
  const restore = async (number: number) =>
    answerOf(
      await server.app.request(`/api/files/${id}/versions/${number}/restore`, {
        method: "POST",
        headers: { cookie },
      }),
    );
  return { server, hub, id, put, restore, session };
};

let s: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  s = await setup();
});
afterEach(() => s.server.stop());

it("eine Version ohne Sitzung wartet auf das Speichern; danach beginnt die Sitzung an ihr", async () => {
  expect(await s.put("von außen")).toEqual([409, "not_all_saved"]);
  expect(await s.put("b1", s.session(1))).toEqual([200, 2]);
  expect(await s.put("von außen")).toEqual([200, 3]);
  expect(s.hub.session(s.id)).toMatchObject({ baseVersion: 3, changes: [] });
  expect(await s.put("b1 und mehr", s.session(1))).toEqual([409, "session_gone"]);
});

it("ebenso das Wiederherstellen", async () => {
  expect(await s.restore(1)).toEqual([409, "not_all_saved"]);
  expect(await s.put("b1", s.session(1))).toEqual([200, 2]);
  expect(await s.restore(1)).toEqual([200, 3]);
  expect(s.hub.session(s.id)).toMatchObject({ baseVersion: 3 });
  expect(await s.put("b1 und mehr", s.session(1))).toEqual([409, "session_gone"]);
});

it("eine signierte Fassung zählt nur mit allen Änderungen und beendet die Sitzung, aus der sie kommt", async () => {
  expect(await s.put("signiert ohne b1", s.session(0, true))).toEqual([409, "changed_since"]);
  expect(await s.put("signiert mit b1", s.session(1, true))).toEqual([200, 2]);
  expect(s.hub.session(s.id)).toMatchObject({ baseVersion: 2, changes: [] });
  expect(await s.put("b1 ohne Signatur", s.session(1))).toEqual([409, "session_gone"]);
});

it("scheitert das Speichern, geht die Sitzung weiter", async () => {
  const wrong = { "if-match": `"${"0".repeat(64)}"` };
  expect(await s.put("signiert", { ...s.session(1, true), ...wrong })).toEqual([409, "changed_since"]);
  expect(s.hub.session(s.id)).toMatchObject({ baseVersion: 1 });
  expect(await s.put("b1", s.session(1))).toEqual([200, 2]);
});
