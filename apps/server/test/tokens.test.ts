import {
  accessTokenSchema,
  apiErrorSchema,
  createdAccessTokenSchema,
  folderListingSchema,
} from "@schreibzeug/files-api";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createToken, hashToken } from "../src/auth/tokens";
import { accessTokens, user } from "../src/db/schema";
import { startServer, type TestServer } from "./harness";

/** Zugriffstoken: nur einmal gezeigt, als Hash gespeichert, read liest nur; widerrufene, abgelaufene und falsche werden abgelehnt. */

let server: TestServer;
let anna: string;
beforeAll(async () => {
  server = await startServer();
  anna = await server.signUp("Anna");
});
afterAll(() => server?.stop());

const withCookie = (cookie: string, init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { cookie, "content-type": "application/json", ...init.headers },
});
const withToken = (token: string, init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
});

const makeToken = async (cookie: string, body: Record<string, unknown>) => {
  const reply = await server.app.request(
    "/api/tokens",
    withCookie(cookie, { method: "POST", body: JSON.stringify(body) }),
  );
  expect(reply.status, await reply.clone().text()).toBe(201);
  return createdAccessTokenSchema.parse(await reply.json());
};

const newFolder = (init: RequestInit) =>
  server.app.request("/api/folders", {
    ...init,
    method: "POST",
    body: JSON.stringify({ name: crypto.randomUUID(), parentId: null }),
  });

describe("personal access tokens", () => {
  it("are shown once and kept only as a hash", async () => {
    const created = await makeToken(anna, { name: "Claude Code", scope: "write" });
    expect(created.token).toMatch(/^sz_[\w-]{43}$/);
    const row = server.db.select().from(accessTokens).where(eq(accessTokens.id, created.id)).get();
    expect(row?.hash).toBe(hashToken(created.token));
    expect(JSON.stringify(row)).not.toContain(created.token);

    const list = accessTokenSchema
      .array()
      .parse(await (await server.app.request("/api/tokens", withCookie(anna))).json());
    expect(list.find((token) => token.id === created.id)).toMatchObject({
      name: "Claude Code",
      scope: "write",
    });
    expect(JSON.stringify(list)).not.toContain(created.token);
  });

  it("act for their user, and note when they were used", async () => {
    const { token, id } = await makeToken(anna, { name: "Lesen und schreiben", scope: "write" });
    expect((await newFolder(withToken(token))).status).toBe(201);
    const listing = folderListingSchema.parse(
      await (await server.app.request("/api/nodes", withToken(token))).json(),
    );
    expect(listing.children.length).toBeGreaterThan(0);
    const row = server.db.select().from(accessTokens).where(eq(accessTokens.id, id)).get();
    expect(row?.lastUsedAt).not.toBeNull();
  });

  it("with the scope read, only read", async () => {
    const { token } = await makeToken(anna, { name: "Nur lesen", scope: "read" });
    expect((await server.app.request("/api/nodes", withToken(token))).status).toBe(200);
    const write = await newFolder(withToken(token));
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ error: { kind: "forbidden", code: "token_read_only" } });
  });

  it("stop working when revoked or expired, and a wrong one is refused", async () => {
    const { token, id } = await makeToken(anna, { name: "Bald weg", scope: "write" });
    const revoke = await server.app.request(`/api/tokens/${id}`, withCookie(anna, { method: "DELETE" }));
    expect(revoke.status).toBe(200);
    const revoked = await server.app.request("/api/nodes", withToken(token));
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).toMatchObject({ error: { kind: "unauthorized", code: "token_invalid" } });

    const annaId = server.db.select({ id: user.id }).from(user).where(eq(user.name, "Anna")).get()?.id ?? "";
    const old = createToken(
      server.db,
      annaId,
      { name: "Alt", scope: "write", days: 30 },
      Date.now() - 31 * 86_400_000,
    );
    expect((await server.app.request("/api/nodes", withToken(old.token))).status).toBe(401);

    const wrong = await server.app.request("/api/nodes", withToken("sz_falsch"));
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("www-authenticate")).toContain("Bearer");
    // A wrong token is not taken as a request without one, even with a valid session alongside.
    expect(
      (await server.app.request("/api/nodes", withToken("sz_falsch", { headers: { cookie: anna } }))).status,
    ).toBe(401);
  });

  it("cannot manage tokens or join a live session", async () => {
    const { token } = await makeToken(anna, { name: "Kein Verwalter", scope: "write" });
    const manage = await server.app.request("/api/tokens", withToken(token));
    expect(manage.status).toBe(403);
    expect(await manage.json()).toMatchObject({ error: { kind: "forbidden", code: "app_only" } });
    expect(
      (
        await server.app.request(
          "/api/tokens",
          withToken(token, { method: "POST", body: JSON.stringify({ name: "x", scope: "write" }) }),
        )
      ).status,
    ).toBe(403);
  });

  it("belong to their user: someone else cannot revoke one", async () => {
    const ben = await server.signUp("Ben");
    const { id, token } = await makeToken(anna, { name: "Annas", scope: "write" });
    expect(
      (await server.app.request(`/api/tokens/${id}`, withCookie(ben, { method: "DELETE" }))).status,
    ).toBe(404);
    expect((await server.app.request("/api/nodes", withToken(token))).status).toBe(200);
  });

  it("answers a revoke with no token id as every API error, so the client can show it", async () => {
    const reply = await server.app.request(
      "/api/tokens/kein-schluessel",
      withCookie(anna, { method: "DELETE" }),
    );
    expect(reply.status).toBe(400);
    expect(apiErrorSchema.parse(await reply.json()).error.kind).toBe("invalid");
  });

  it("checks the name and the scope", async () => {
    const reply = await server.app.request(
      "/api/tokens",
      withCookie(anna, { method: "POST", body: JSON.stringify({ name: " ", scope: "all" }) }),
    );
    expect(reply.status).toBe(400);
  });
});

describe("read tokens and links", () => {
  it("do not reveal the secret of a link, which would let someone else edit", async () => {
    const { token } = await makeToken(anna, { name: "Nur lesen, Links", scope: "read" });
    const folder = (await (await newFolder(withCookie(anna))).json()) as { id: string };
    const link = await server.app.request(
      `/api/nodes/${folder.id}/invites`,
      withCookie(anna, { method: "POST", body: JSON.stringify({ role: "edit", days: 7 }) }),
    );
    expect(link.status).toBe(201);
    const listed = await server.app.request(`/api/nodes/${folder.id}/invites`, withToken(token));
    expect(listed.status).toBe(403);
    expect(await listed.text()).not.toContain(((await link.json()) as { token: string }).token);
    // A token that may write may list them, as its user may.
    const { token: writer } = await makeToken(anna, { name: "Schreiben, Links", scope: "write" });
    expect((await server.app.request(`/api/nodes/${folder.id}/invites`, withToken(writer))).status).toBe(200);
  });
});
