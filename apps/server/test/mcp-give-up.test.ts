import { randomUUID } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type AgentRequest, nodeSchema } from "@schreibzeug/files-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCalls } from "../src/mcp-calls";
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

/**
 * Auf einem ausgelasteten Runner kommt die Absage später an. Kürzer als die Frist des Servers im Test
 * (harness.ts, 1 s, davon 200 ms schon um), damit nicht sie den Auftrag zurücknimmt.
 */
const TAKEN_BACK = { timeout: 600, interval: 10 };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a client that gives up", () => {
  it.each(["auto", "legacy"] as const)("has its job taken back (%s)", async (mode) => {
    const client = await clientWith(mode, await tokenFor(server, cookie, "write"));
    const file = await document(`Aufgegeben ${mode}`);
    const tab = waitingTab(file.id);
    await expect(insert(client, file.id, 200)).rejects.toThrow("timed out");
    await expect.poll(() => tab.got, TAKEN_BACK).toEqual(["job", "withdraw"]);
    tab.close();
  });

  /** Zwei Aufträge zugleich, der erste Client gibt auf; was die beiden Tabs bis dahin bekommen. */
  const twoJobs = async (first: Client, second: Client) => {
    const names = [`Erstes ${randomUUID()}`, `Zweites ${randomUUID()}`] as const;
    const files = [await document(names[0]), await document(names[1])] as const;
    const tabs = files.map(({ id }) => waitingTab(id));
    const [giving, waiting] = [insert(first, files[0].id, 200), insert(second, files[1].id, 5_000)];
    await expect(giving).rejects.toThrow("timed out");
    // Erst wenn der erste Auftrag zurück ist, zeigt sich, ob der zweite unberührt bleibt.
    await expect.poll(() => tabs[0]?.got, TAKEN_BACK).toEqual(["job", "withdraw"]);
    await pause(100);
    const got = tabs.map((tab) => [...tab.got]);
    for (const tab of tabs) tab.close();
    await waiting;
    return got;
  };

  // Beide Clients zählen von vorn, ihre Aufrufe haben dieselbe Nummer.
  const twoClients = async (mode: "auto" | "legacy", isSameToken: boolean) => {
    const token = await tokenFor(server, cookie, "write");
    const other = isSameToken ? token : await tokenFor(server, cookie, "write");
    return twoJobs(await clientWith(mode, token), await clientWith(mode, other));
  };

  it("does not touch another job of the same client", async () => {
    const client = await clientWith("legacy", await tokenFor(server, cookie, "write"));
    expect(await twoJobs(client, client)).toEqual([["job", "withdraw"], ["job"]]);
  });

  // MCP 2026-07-28, basic/transports/streamable-http: Über HTTP sagt dort nur das Ende der Anfrage ab.
  it("does not touch the job of a client from 2026-07-28 when an older one cancels the same number", async () => {
    const token = await tokenFor(server, cookie, "write");
    const [older, newer] = [await clientWith("legacy", token), await clientWith("auto", token)];
    // Der ältere hat die Nummer 0 für `initialize` gebraucht; so haben beide Aufrufe die 1.
    await newer.listTools();
    expect(await twoJobs(older, newer)).toEqual([["job", "withdraw"], ["job"]]);
  });

  it.each(["auto", "legacy"] as const)(
    "does not touch the job of another access token (%s)",
    async (mode) => {
      expect(await twoClients(mode, false)).toEqual([["job", "withdraw"], ["job"]]);
    },
  );

  it("takes back every job with that number of an older client's access token, its own for sure", async () => {
    expect(await twoClients("legacy", true)).toEqual([
      ["job", "withdraw"],
      ["job", "withdraw"],
    ]);
    expect(await twoClients("auto", true)).toEqual([["job", "withdraw"], ["job"]]);
  });

  it("understands a call without content-length and a cancellation in a batch", async () => {
    const token = await tokenFor(server, cookie, "write");
    const file = await document("Gestückelt");
    const tab = waitingTab(file.id);
    const post = (body: string | ReadableStream) =>
      fetch(`http://localhost:${http.port}/mcp`, {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "mcp-protocol-version": "2025-03-26",
        },
        body,
      });
    const call = JSON.stringify({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "insert_content", arguments: { id: file.id, markdown: "x" } },
    });
    const reply = post(new Blob([call]).stream());
    await expect.poll(() => tab.got).toEqual(["job"]);
    const cancelled = { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 5 } };
    await post(JSON.stringify([cancelled]));
    await expect.poll(() => tab.got, TAKEN_BACK).toEqual(["job", "withdraw"]);
    tab.close();
    await reply;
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

describe("the calls someone still waits for", () => {
  it("are forgotten once they are answered or fail", async () => {
    const calls = createCalls();
    await calls.track("a", 1, async () => expect(calls.count()).toBe(1));
    await calls.track("a", 1, () => Promise.reject(new Error("kaputt"))).catch(() => {});
    expect(calls.count()).toBe(0);
  });
});
