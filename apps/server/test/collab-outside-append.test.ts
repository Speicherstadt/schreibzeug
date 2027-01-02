import { nodeSchema, sessionSaveHeaders } from "@schreibzeug/files-api";
import { type Api, TOOLS } from "@schreibzeug/mcp";
import { xlsx } from "@schreibzeug/ooxml";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { startServer, type TestServer } from "./harness";
import { change } from "./journal-harness";

const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
const sheetOf = (...names: string[]) =>
  xlsx([{ name: "Artikel", rows: names.map((name) => [name]) }]) as Uint8Array<ArrayBuffer>;

let server: TestServer;
let hub: ReturnType<typeof createHub>;
beforeEach(async () => {
  hub = createHub({ access: async () => ({ version: 1, role: "owner" }) });
  server = await startServer({ collab: { hub, upgradeWebSocket } });
});
afterEach(() => server.stop());

const toolOf = (name: string) => {
  const tool = TOOLS.find((one) => one.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool;
};

it("Zeilen, die über MCP dazukommen, verdrängen nicht, was Ben speichert, während sie entstehen", async () => {
  const cookie = await server.signUp("Anna");
  const request: Api = async (path, init) =>
    server.app.request(path, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie } });
  const form = new FormData();
  form.set("file", new File([sheetOf("Stift")], "Preise.xlsx"));
  const { id } = nodeSchema.parse(await (await request("/api/files", { method: "POST", body: form })).json());

  const messages: Array<Record<string, unknown>> = [];
  const ben = (await hub.open(id, { id: "ben", name: "Ben" }, (sent) => messages.push(sent))) as string;
  hub.message(ben, { type: "auth", user: { id: "ben" } });
  hub.message(ben, change(["b1"]));
  const session = { baseVersion: 1, index: 1, key: String(messages[0]?.key), cuts: 0, member: ben };
  const saves = [
    () =>
      request(`/api/files/${id}/content`, {
        method: "PUT",
        body: sheetOf("Stift", "Block von Ben"),
        headers: sessionSaveHeaders(session),
      }),
  ];
  /** Bens Editor speichert, nachdem das Werkzeug die Datei gelesen hat und bevor es speichert. */
  const api: Api = async (path, init) => {
    if (init?.method === "PUT") await saves.pop()?.();
    return request(path, init);
  };
  const run = (name: string, input: Record<string, unknown>) =>
    toolOf(name).run(
      { api, origin: "", confirm: async () => "not_asked", signal: new AbortController().signal },
      input as never,
    );
  const readBack = async () => JSON.stringify(await run("read_sheet", { id }));

  const appended = await run("append_rows", { id, rows: [["Heft"]] });
  expect(saves).toEqual([]);
  expect(await readBack()).toContain("Block von Ben");
  expect(appended).toMatchObject({ ok: false });
  expect(hub.session(id)).toMatchObject({ baseVersion: 1 });

  expect(await run("append_rows", { id, rows: [["Heft"]] })).toMatchObject({ ok: true });
  expect(await readBack()).toContain("Block von Ben");
  expect(await readBack()).toContain("Heft");
});
