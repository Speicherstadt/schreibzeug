import { type AgentRequest, nodeSchema } from "@schreibzeug/files-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./harness";
import { tokenFor } from "./mcp-client";

/*
 * Wer fremde Aufrufe absagen will (#391): `notifications/cancelled` als rohe Anfrage über echtes HTTP,
 * wie ein Angreifer sie schickt.
 */

let server: TestServer;
let http: ReturnType<typeof Bun.serve>;
let anna: string;
beforeAll(async () => {
  server = await startServer();
  http = Bun.serve({ port: 0, fetch: (request) => server.mcp.fetch(request) });
  anna = await server.signUp("Anna");
});
afterAll(async () => {
  await http.stop(true);
  await server.stop();
});

const userIdOf = async (cookie: string) => {
  const session = await server.app.request("/api/auth/get-session", { headers: { cookie } });
  return ((await session.json()) as { user: { id: string } }).user.id;
};

/** Ein Tab dieser Person mit einem neuen Dokument, in dem niemand auf „Erlauben“ klickt. */
const waitingTab = async (cookie: string, name: string) => {
  const reply = await server.app.request("/api/files/blank", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ name, parentId: null, format: "docx" }),
  });
  const { id } = nodeSchema.parse(await reply.json());
  const got: AgentRequest["type"][] = [];
  const tab = server.agent.join(await userIdOf(cookie), id, ({ type }) => got.push(type));
  return { id, got, close: () => server.agent.leave(tab) };
};

const MODERN = "2026-07-28";
const LEGACY = "2025-11-25";
const headersFor = (token: string | null, version: string): Record<string, string> => ({
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
  "mcp-protocol-version": version,
  ...(token ? { authorization: `Bearer ${token}` } : {}),
});
const post = (body: unknown, headers: Record<string, string>) =>
  fetch(`http://localhost:${http.port}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });

const callFor = (fileId: string, id: unknown, _meta?: object) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: "insert_content", arguments: { id: fileId, markdown: "x" }, _meta },
});
const cancel = (requestId?: unknown) => ({
  jsonrpc: "2.0",
  method: "notifications/cancelled",
  params: { requestId },
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Anna wartet auf ihren Aufruf mit dieser Nummer; `attack` läuft, und das hat ihr Tab danach bekommen. */
const during = async (
  name: string,
  id: unknown,
  attack: (token: string) => Promise<unknown>,
  _meta?: object,
) => {
  const token = await tokenFor(server, anna, "write");
  const tab = await waitingTab(anna, name);
  const waiting = post(callFor(tab.id, id, _meta), headersFor(token, LEGACY));
  await expect.poll(() => tab.got).toEqual(["job"]);
  await attack(token);
  await pause(50);
  const got = [...tab.got];
  tab.close();
  await waiting;
  return got;
};

const cancelAs = (version: string) => (token: string) => post(cancel(7), headersFor(token, version));

describe("a cancellation from someone else", () => {
  it.each(["https://evil.example", "null"])(
    "is refused from the foreign origin %s, even with the key",
    async (origin) => {
      const got = await during(`Origin ${origin === "null"}`, 7, async (token) => {
        for (const version of [LEGACY, MODERN]) {
          const reply = await post(cancel(7), { ...headersFor(token, version), origin });
          expect(reply.status).toBe(403);
        }
      });
      expect(got).toEqual(["job"]);
    },
  );

  it("does nothing without a key, with a revoked one, a read-only one or another account's", async () => {
    const eve = await server.signUp("Eve");
    const revoked = await tokenFor(server, anna, "write");
    const list = await (await server.app.request("/api/tokens", { headers: { cookie: anna } })).json();
    const { id } = (list as { id: string }[])[0] ?? { id: "" };
    const gone = await server.app.request(`/api/tokens/${id}`, {
      method: "DELETE",
      headers: { cookie: anna },
    });
    expect(gone.ok).toBe(true);
    const others = [await tokenFor(server, anna, "read"), await tokenFor(server, eve, "write")];
    const got = await during("Fremde Schlüssel", 7, async () => {
      for (const token of [null, revoked])
        expect((await post(cancel(7), headersFor(token, LEGACY))).status).toBe(401);
      for (const token of others) {
        // Ob es die Nummer gerade gibt, verrät die Antwort nicht.
        const [hit, miss] = [
          await post(cancel(7), headersFor(token, LEGACY)),
          await post(cancel(8), headersFor(token, LEGACY)),
        ];
        expect([hit.status, await hit.text()]).toEqual([miss.status, await miss.text()]);
      }
    });
    expect(got).toEqual(["job"]);
  });
});

describe("a cancellation with a strange number", () => {
  it("hits only the call with exactly that number", async () => {
    const strange = [
      undefined,
      null,
      "7",
      " 7",
      [7],
      { valueOf: 7 },
      true,
      7.5,
      1e308,
      "x".repeat(1_000_000),
    ];
    const got = await during("Seltsame Nummern", 7, async (token) => {
      for (const requestId of strange) await post(cancel(requestId), headersFor(token, LEGACY));
      for (const requestId of strange) await post([cancel(requestId)], headersFor(token, "2025-03-26"));
    });
    expect(got).toEqual(["job"]);
  });
});

describe("which protocol a call or a cancellation belongs to", () => {
  const key = (name: string) => `io.modelcontextprotocol/${name}`;
  // Erst `protocolVersion` in `_meta` macht eine Anfrage zu einer nach 2026-07-28; mit den anderen Schlüsseln
  // allein bleibt sie für das SDK beim alten Protokoll.
  it.each([
    { progressToken: 7 },
    { [key("clientInfo")]: { name: "alt", version: "1" } },
    { [key("logLevel")]: "info" },
  ])("takes back the job of an older client that sends %j", async (_meta) => {
    const got = await during(`Meta ${JSON.stringify(_meta).length}`, 7, cancelAs(LEGACY), _meta);
    expect(got).toEqual(["job", "withdraw"]);
  });

  // MCP 2026-07-28, basic/transports/streamable-http: Über HTTP sagt dort nur das Ende der Anfrage ab.
  it("does not touch an older client's job when the cancellation comes with 2026-07-28", async () => {
    expect(await during("Neue Absage", 7, cancelAs(MODERN))).toEqual(["job"]);
  });
});
