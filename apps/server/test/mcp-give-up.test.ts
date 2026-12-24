import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type AgentRequest, nodeSchema } from "@schreibzeug/files-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./harness";
import { tokenFor } from "./mcp-client";

/*
 * Ein MCP-Client, der nicht länger wartet (#391), über echtes HTTP: Nur dort zeigt sich, was der Client
 * des SDK dann tut. Ab Protokoll 2026-07-28 („auto“) bricht er die Anfrage ab, davor („legacy“)
 * schickt er `notifications/cancelled`.
 */

let server: TestServer;
let http: ReturnType<typeof Bun.serve>;
let cookie: string;
let userId: string;
beforeAll(async () => {
  server = await startServer();
  http = Bun.serve({ port: 0, fetch: (request) => server.mcp.fetch(request) });
  cookie = await server.signUp("Anna");
  const session = await server.app.request("/api/auth/get-session", { headers: { cookie } });
  userId = ((await session.json()) as { user: { id: string } }).user.id;
});
afterAll(async () => {
  await http.stop(true);
  await server.stop();
});

const clientWith = async (mode: "auto" | "legacy", token: string) => {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode } });
  const transport = new StreamableHTTPClientTransport(new URL(`http://localhost:${http.port}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport as Parameters<Client["connect"]>[0]);
  return client;
};

const document = async (name: string) =>
  nodeSchema.parse(
    await (
      await server.app.request("/api/files/blank", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ name, parentId: null, format: "docx" }),
      })
    ).json(),
  );

/** Ein Tab, in dem niemand auf „Erlauben“ klickt, und was er bekommt. */
const waitingTab = (fileId: string) => {
  const got: AgentRequest["type"][] = [];
  const tab = server.agent.join(userId, fileId, ({ type }) => got.push(type));
  return { got, close: () => server.agent.leave(tab) };
};

const insert = (client: Client, id: string, timeout: number) =>
  client.callTool({ name: "insert_content", arguments: { id, markdown: "x" } }, { timeout });

// Kürzer als die Frist des Servers im Test (harness.ts, 1 s), damit nicht sie den Auftrag zurücknimmt.
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a client that gives up", () => {
  it.each(["auto", "legacy"] as const)("has its job taken back (%s)", async (mode) => {
    const client = await clientWith(mode, await tokenFor(server, cookie, "write"));
    const file = await document(`Aufgegeben ${mode}`);
    const tab = waitingTab(file.id);
    await expect(insert(client, file.id, 200)).rejects.toThrow("timed out");
    await pause(200);
    expect(tab.got).toEqual(["job", "withdraw"]);
    tab.close();
  });

  it.each(["auto", "legacy"] as const)("does not touch what another client asked for (%s)", async (mode) => {
    const first = await clientWith(mode, await tokenFor(server, cookie, "write"));
    const second = await clientWith(mode, await tokenFor(server, cookie, "write"));
    const [mine, other] = [await document(`Meins ${mode}`), await document(`Anderes ${mode}`)];
    const tabs = [waitingTab(mine.id), waitingTab(other.id)] as const;
    // Beide Clients zählen von vorn, ihre Aufrufe haben dieselbe Nummer.
    const waiting = insert(second, other.id, 5_000);
    await expect(insert(first, mine.id, 200)).rejects.toThrow("timed out");
    await pause(100);
    expect(tabs.map(({ got }) => got)).toEqual([["job", "withdraw"], ["job"]]);
    for (const tab of tabs) tab.close();
    await waiting;
  });

  it("sends nothing more once the tab has answered", async () => {
    const client = await clientWith("auto", await tokenFor(server, cookie, "write"));
    const file = await document("Beantwortet");
    const got: string[] = [];
    const tab = server.agent.join(userId, file.id, ({ type, id }) => {
      got.push(type);
      queueMicrotask(() => server.agent.reply(tab, { type: "result", id, ok: true, text: "fertig" }));
    });
    await insert(client, file.id, 5_000);
    await client.close();
    await pause(100);
    expect(got).toEqual(["job"]);
    server.agent.leave(tab);
  });

  // MCP 2025-11-25, basic/transports: „Disconnection SHOULD NOT be interpreted as the client cancelling“.
  it("keeps the job of an older client that only lost its connection", async () => {
    const token = await tokenFor(server, cookie, "write");
    const file = await document("Getrennt");
    const tab = waitingTab(file.id);
    const connection = new AbortController();
    const reply = fetch(`http://localhost:${http.port}/mcp`, {
      method: "POST",
      signal: connection.signal,
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "insert_content", arguments: { id: file.id, markdown: "x" } },
      }),
    }).catch(() => null);
    await expect.poll(() => tab.got).toEqual(["job"]);
    connection.abort();
    await reply;
    await pause(200);
    expect(tab.got).toEqual(["job"]);
    tab.close();
  });
});
