import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { markClientAddress } from "../src/auth/client-ip";
import { SOCKET_CLOSE } from "../src/collab/limits";
import { account } from "../src/db/schema";
import { startServer, type TestServer } from "./harness";

/**
 * Das eigene Passwort in der App ändern: Better Auths `/change-password` (docs/internals/accounts-internals.md,
 * „Changing the password“). Jeder Angriff hier muss scheitern: ohne aktuelles Passwort, für jemand
 * anderen, ohne Sitzung, von fremder Origin, durch Raten.
 */
let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server?.stop());

const OLD = "geheim-genug";
/** Die eigene Origin der App, die ein Browser mitschickt (Better Auth prüft sie bei Anfragen mit Cookie). */
const SELF = "http://localhost";
const NEW = "ein-ganz-neues-passwort";

const cookieOf = (reply: Response) =>
  reply.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const signIn = (email: string, password: string) =>
  server.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

const changePassword = (
  cookie: string | null,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) =>
  server.app.request("/api/auth/change-password", {
    method: "POST",
    headers: { "content-type": "application/json", origin: SELF, ...(cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify(body),
  });

const sessionOf = async (cookie: string) =>
  (await (await server.app.request("/api/auth/get-session", { headers: { cookie } })).json()) as {
    user: { id: string };
    session: { id: string };
  } | null;

const codeOf = async (reply: Response) => ((await reply.json()) as { code?: string }).code;

describe("changing the password", () => {
  it("takes the new password with the current one; the old one no longer signs in", async () => {
    const anna = await server.signUp("Anna");
    const reply = await changePassword(anna, { currentPassword: OLD, newPassword: NEW });
    expect(reply.status, await reply.clone().text()).toBe(200);
    expect((await signIn("anna@example.org", OLD)).status).toBe(401);
    expect((await signIn("anna@example.org", NEW)).status).toBe(200);
  });

  it("refuses without the current password or with a wrong one, and keeps the old", async () => {
    const ben = await server.signUp("Ben");
    expect((await changePassword(ben, { newPassword: NEW })).status).toBe(400);
    const wrong = await changePassword(ben, { currentPassword: "falsch-geraten!", newPassword: NEW });
    expect(wrong.status).toBe(400);
    expect(await codeOf(wrong)).toBe("INVALID_PASSWORD");
    expect((await signIn("ben@example.org", OLD)).status).toBe(200);
    expect((await signIn("ben@example.org", NEW)).status).toBe(401);
  });

  it("keeps the rules for a new password: at least 12 characters", async () => {
    const cleo = await server.signUp("Cleo");
    const short = await changePassword(cleo, { currentPassword: OLD, newPassword: "kurz" });
    expect(short.status).toBe(400);
    expect(await codeOf(short)).toBe("PASSWORD_TOO_SHORT");
    expect((await signIn("cleo@example.org", OLD)).status).toBe(200);
  });

  it("changes only the signed-in person's own password, whatever the request names", async () => {
    const dora = await server.signUp("Dora");
    const emil = await server.signUp("Emil");
    const emilId = (await sessionOf(emil))?.user.id;
    const reply = await changePassword(dora, {
      currentPassword: OLD,
      newPassword: NEW,
      userId: emilId,
      email: "emil@example.org",
    });
    expect(reply.status).toBe(200);
    expect((await signIn("emil@example.org", OLD)).status).toBe(200);
    expect((await signIn("emil@example.org", NEW)).status).toBe(401);
    expect((await signIn("dora@example.org", NEW)).status).toBe(200);
  });

  it("needs a session: neither no one nor a personal access token may change it", async () => {
    const finn = await server.signUp("Finn");
    const created = await server.app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: finn, "content-type": "application/json" },
      body: JSON.stringify({ name: "Claude Code", scope: "write" }),
    });
    const { token } = (await created.json()) as { token: string };
    expect((await changePassword(null, { currentPassword: OLD, newPassword: NEW })).status).toBe(401);
    const byToken = await changePassword(
      null,
      { currentPassword: OLD, newPassword: NEW },
      { authorization: `Bearer ${token}` },
    );
    expect(byToken.status).toBe(401);
    expect((await signIn("finn@example.org", OLD)).status).toBe(200);
  });

  it("refuses a request with the cookie from another origin", async () => {
    const gina = await server.signUp("Gina");
    const reply = await changePassword(
      gina,
      { currentPassword: OLD, newPassword: NEW },
      { origin: "https://evil.example" },
    );
    expect(reply.status).toBe(403);
    expect((await signIn("gina@example.org", OLD)).status).toBe(200);
  });

  it("signs out every other device and closes its editors, even when the request asks not to", async () => {
    const hanna = await server.signUp("Hanna");
    const other = cookieOf(await signIn("hanna@example.org", OLD));
    const otherSession = await sessionOf(other);
    if (!otherSession) throw new Error("The second sign-in has no session.");
    const closed: Array<[number, string]> = [];
    server.agent.join(otherSession.user.id, crypto.randomUUID(), () => {}, {
      close: (code: number, reason: string) => closed.push([code, reason]),
      session: otherSession.session.id,
    });

    const reply = await changePassword(hanna, {
      currentPassword: OLD,
      newPassword: NEW,
      revokeOtherSessions: false,
    });
    expect(reply.status).toBe(200);
    expect(await sessionOf(other)).toBeNull();
    expect(closed).toEqual([[SOCKET_CLOSE.signedOut, "Signed out"]]);
    // Dieses Gerät bleibt angemeldet, mit der neuen Sitzung aus der Antwort.
    const renewed = cookieOf(reply);
    expect(renewed).not.toBe("");
    expect((await sessionOf(renewed))?.user.id).toBe(otherSession.user.id);
  });

  it("leaves personal access tokens valid: they are revoked on their own", async () => {
    const ida = await server.signUp("Ida");
    const created = await server.app.request("/api/tokens", {
      method: "POST",
      headers: { cookie: ida, "content-type": "application/json" },
      body: JSON.stringify({ name: "Claude Code", scope: "read" }),
    });
    const { token } = (await created.json()) as { token: string };
    expect((await changePassword(ida, { currentPassword: OLD, newPassword: NEW })).status).toBe(200);
    const listing = await server.app.request("/api/nodes?parent=root", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listing.status).toBe(200);
  });

  it("says so for an account without a password (one that signs in only through Kontext)", async () => {
    const jan = await server.signUp("Jan");
    const janId = (await sessionOf(jan))?.user.id ?? "";
    server.db
      .delete(account)
      .where(and(eq(account.userId, janId), eq(account.providerId, "credential")))
      .run();
    const reply = await changePassword(jan, { currentPassword: OLD, newPassword: NEW });
    expect(reply.status).toBe(400);
    expect(await codeOf(reply)).toBe("CREDENTIAL_ACCOUNT_NOT_FOUND");
  });
});

describe("guessing the current password", () => {
  it("is limited like signing in: a few tries in ten seconds per client", async () => {
    const limited = await startServer({ rateLimit: true });
    try {
      const kai = await limited.signUp("Kai");
      const attempt = (peer: string) =>
        limited.app.request(
          markClientAddress(
            new Request("http://localhost/api/auth/change-password", {
              method: "POST",
              headers: { "content-type": "application/json", origin: SELF, cookie: kai },
              body: JSON.stringify({ currentPassword: "falsch-geraten!", newPassword: NEW }),
            }),
            peer,
            [],
          ),
        );
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await attempt("203.0.113.7")).status);
      expect(statuses.slice(0, 3)).toEqual([400, 400, 400]);
      expect(statuses.at(-1)).toBe(429);
    } finally {
      await limited.stop();
    }
  });
});
