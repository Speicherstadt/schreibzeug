import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managedAccountSchema, meSchema, nodeSchema, resetLinkSchema } from "@schreibzeug/files-api";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setLocked as lockAs, makeFirstAdmin, setRole as setRoleAs } from "../src/accounts/status";
import { createBearer } from "../src/auth/bearer";
import { SOCKET_CLOSE } from "../src/collab/limits";
import { connect, migrateDatabase } from "../src/db/database";
import { account, accountStatus, session, user, verification } from "../src/db/schema";
import { startServer, type TestServer } from "./harness";

/**
 * Konten verwalten (#153, docs/accounts.md „Managing accounts“): die Admin-Rolle, Sperren und der
 * Link zum Zurücksetzen. Jeder Angriff hier muss scheitern: ein Nicht-Admin auf Admin-Routen, ein
 * Admin mit Zugangsschlüssel oder Kontext-Token statt Sitzung, ein gesperrtes Konto auf jedem Weg
 * hinein, der letzte Admin, der sich selbst die Rolle nimmt, ein Link, der zweimal oder zu spät kommt.
 */
const ISSUER = "https://kontext.example.org/api/auth";
const AUDIENCE = "https://dokumente.example.org";
const SELF = "http://localhost";
const PASSWORD = "geheim-genug";

let server: TestServer;
let kontextToken: (claims: Record<string, unknown>) => Promise<string>;
/** Das erste Konto des Servers: Admin. */
let ada: string;
let adaId: string;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "EdDSA" }] });
  kontextToken = (claims) =>
    new SignJWT({ email_verified: true, ...claims })
      .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  server = await startServer({
    bearer: (db, onSessionsEnded) =>
      createBearer({
        db,
        issuer: ISSUER,
        audience: AUDIENCE,
        clientId: "schreibzeug",
        providerId: "oidc",
        keys,
        onSessionsEnded,
      }),
  });
  ada = await server.signUp("Ada");
  adaId = await idOf(ada);
});
afterAll(() => server?.stop());

const call = (path: string, init: RequestInit & { cookie?: string; bearer?: string } = {}) => {
  const { cookie, bearer, headers, ...rest } = init;
  return server.app.request(path, {
    ...rest,
    headers: {
      "content-type": "application/json",
      origin: SELF,
      ...(cookie ? { cookie } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...headers,
    },
  });
};
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });

const cookieOf = (reply: Response) =>
  reply.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const signIn = (email: string, password = PASSWORD) =>
  call("/api/auth/sign-in/email", json("POST", { email, password }));

const idOf = async (cookie: string): Promise<string> =>
  ((await (await call("/api/auth/get-session", { cookie })).json()) as { user: { id: string } }).user.id;

const sessionOf = async (cookie: string) =>
  (await (await call("/api/auth/get-session", { cookie })).json()) as {
    user: { id: string };
    session: { id: string };
  } | null;

const roleOf = async (cookie: string) =>
  meSchema.parse(await (await call("/api/me", { cookie })).json()).role;

const accounts = async (cookie = ada) =>
  managedAccountSchema.array().parse(await (await call("/api/admin/accounts", { cookie })).json());

const lock = (id: string, locked: boolean, cookie = ada) =>
  call(`/api/admin/accounts/${id}/lock`, { cookie, ...json("PUT", { locked }) });
const setRole = (id: string, role: "admin" | "user", cookie = ada) =>
  call(`/api/admin/accounts/${id}/role`, { cookie, ...json("PUT", { role }) });
const resetLink = (id: string, cookie = ada) =>
  call(`/api/admin/accounts/${id}/reset-link`, { cookie, method: "POST" });

const makeToken = async (cookie: string, scope: "read" | "write" = "write") => {
  const reply = await call("/api/tokens", { cookie, ...json("POST", { name: "Skript", scope }) });
  return ((await reply.json()) as { token: string }).token;
};

/** Better Auths Fehlercode (seine Antworten tragen ihn oben, nicht unter `error`). */
const codeOf = async (reply: Response) => ((await reply.json()) as { code?: string }).code;

const errorCode = async (reply: Response) =>
  ((await reply.json()) as { error?: { code?: string } }).error?.code;

/** Ein neues Konto mit eigener Adresse je Test, als Cookie und Id. */
const person = async (name: string) => {
  const cookie = await server.signUp(name, `${name.toLowerCase()}-${crypto.randomUUID()}@example.org`);
  const id = await idOf(cookie);
  const email = (
    (await (await call("/api/auth/get-session", { cookie })).json()) as { user: { email: string } }
  ).user.email;
  return { cookie, id, email };
};

describe("the first account", () => {
  it("is admin; every later one is not", async () => {
    expect(await roleOf(ada)).toBe("admin");
    const { cookie } = await person("Bert");
    expect(await roleOf(cookie)).toBe("user");
  });

  // Better Auth stempelt `created_at` auf die Millisekunde; das zweite Konto derselben Millisekunde
  // mit der kleineren Id ist dann das „älteste“, obwohl das erste schon Admin ist.
  it("stays the only admin when a second account is created in the same millisecond", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-first-admin-"));
    try {
      const connection = connect(join(dir, "neu.db"));
      const { db } = connection;
      migrateDatabase(db);
      const at = new Date(1_000);
      const create = (id: string) => {
        db.insert(user)
          .values({
            id,
            name: id,
            email: `${id}@example.org`,
            emailVerified: false,
            createdAt: at,
            updatedAt: at,
          })
          .run();
        makeFirstAdmin(db, id);
      };
      create("zuerst");
      create("aaa-danach");
      expect(
        db
          .select({ id: accountStatus.userId })
          .from(accountStatus)
          .where(eq(accountStatus.role, "admin"))
          .all(),
      ).toEqual([{ id: "zuerst" }]);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("admin routes", () => {
  it("refuse whoever is not admin, and change nothing", async () => {
    const mallory = await person("Mallory");
    const target = await person("Ziel");
    const attempts = [
      call("/api/admin/accounts", { cookie: mallory.cookie }),
      lock(target.id, true, mallory.cookie),
      setRole(mallory.id, "admin", mallory.cookie),
      setRole(adaId, "user", mallory.cookie),
      resetLink(target.id, mallory.cookie),
    ];
    for (const reply of await Promise.all(attempts)) {
      expect(reply.status).toBe(403);
      expect(await errorCode(reply)).toBe("admin_only");
    }
    expect(await roleOf(mallory.cookie)).toBe("user");
    expect(await roleOf(ada)).toBe("admin");
    expect((await call("/api/nodes?parent=root", { cookie: target.cookie })).status).toBe(200);
  });

  it("refuse without a session", async () => {
    expect((await call("/api/admin/accounts")).status).toBe(401);
  });

  it("refuse an admin's personal access token and an admin's token from Kontext: only in the app", async () => {
    const token = await makeToken(ada);
    const byToken = await call("/api/admin/accounts", { bearer: token });
    expect(byToken.status).toBe(403);
    expect(await errorCode(byToken)).toBe("app_only");

    // Ein zweiter Admin, der über Kontext kommt.
    const kontextAdmin = await kontextToken({ sub: "k-admin", email: "k-admin@example.org", name: "K" });
    expect((await call("/api/nodes?parent=root", { bearer: kontextAdmin })).status).toBe(200);
    const kId = (await accounts()).find((entry) => entry.email === "k-admin@example.org")?.id ?? "";
    expect((await setRole(kId, "admin")).status).toBe(200);
    const byProvider = await call("/api/admin/accounts", { bearer: kontextAdmin });
    expect(byProvider.status).toBe(403);
    expect(await errorCode(byProvider)).toBe("app_only");
    expect((await setRole(kId, "user")).status).toBe(200);
  });

  it("refuse a request with the admin's cookie from another origin", async () => {
    const target = await person("Fremd");
    const foreign = await call(`/api/admin/accounts/${target.id}/lock`, {
      cookie: ada,
      ...json("PUT", { locked: true }),
      headers: { origin: "https://evil.example" },
    });
    expect(foreign.status).toBe(403);
    expect((await call("/api/nodes?parent=root", { cookie: target.cookie })).status).toBe(200);
  });

  it("answer 404 for an account that does not exist", async () => {
    const reply = await lock("gibt-es-nicht", true);
    expect(reply.status).toBe(404);
    expect(await errorCode(reply)).toBe("account_not_found");
  });
});

describe("the list of accounts", () => {
  it("shows name, address, role, lock, last sign-in, the room taken and whether there is a password", async () => {
    const lena = await person("Lena");
    const form = new FormData();
    form.append("file", new File(["zwölf Zeichen"], "Notiz.txt", { type: "text/plain" }));
    nodeSchema.parse(
      await (
        await server.app.request("/api/files", {
          method: "POST",
          body: form,
          headers: { cookie: lena.cookie, origin: SELF },
        })
      ).json(),
    );
    const entry = (await accounts()).find((found) => found.id === lena.id);
    expect(entry).toMatchObject({
      name: "Lena",
      email: lena.email,
      role: "user",
      locked: false,
      canReset: true,
    });
    expect(entry?.usedBytes).toBe(new TextEncoder().encode("zwölf Zeichen").length);
    expect(entry?.lastSignInAt).not.toBeNull();
  });
});

describe("a locked account", () => {
  it("is out on every way in: session, sign-in, access token, Kontext and open editors", async () => {
    const tom = await person("Tom");
    const token = await makeToken(tom.cookie);
    const other = cookieOf(await signIn(tom.email));
    const otherSession = await sessionOf(other);
    const closed: Array<[number, string]> = [];
    server.agent.join(tom.id, crypto.randomUUID(), () => {}, {
      close: (code: number, reason: string) => closed.push([code, reason]),
      session: otherSession?.session.id ?? "",
    });

    expect((await lock(tom.id, true)).status).toBe(200);

    expect(server.db.select().from(session).where(eq(session.userId, tom.id)).all()).toEqual([]);
    expect((await call("/api/nodes?parent=root", { cookie: tom.cookie })).status).toBe(401);
    expect(closed).toEqual([[SOCKET_CLOSE.signedOut, "Signed out"]]);
    const byToken = await call("/api/nodes?parent=root", { bearer: token });
    expect(byToken.status).toBe(403);
    expect(await errorCode(byToken)).toBe("account_locked");
    const again = await signIn(tom.email);
    expect(again.status).toBe(403);
    expect(await codeOf(again)).toBe("ACCOUNT_LOCKED");
    expect(cookieOf(again)).toBe("");

    // Entsperrt kommt es wieder herein, und der Schlüssel gilt wieder.
    expect((await lock(tom.id, false)).status).toBe(200);
    expect((await signIn(tom.email)).status).toBe(200);
    expect((await call("/api/nodes?parent=root", { bearer: token })).status).toBe(200);
  });

  it("is out with a token from Kontext too, and gets no session by signing in there", async () => {
    const claims = { sub: "k-ina", email: "ina@example.org", name: "Ina" };
    expect((await call("/api/nodes?parent=root", { bearer: await kontextToken(claims) })).status).toBe(200);
    const ina = (await accounts()).find((entry) => entry.email === "ina@example.org");
    expect((await lock(ina?.id ?? "", true)).status).toBe(200);
    const reply = await call("/api/nodes?parent=root", { bearer: await kontextToken(claims) });
    expect(reply.status).toBe(403);
    expect(await errorCode(reply)).toBe("account_locked");
  });

  it("keeps what it shared usable for others (Annahme)", async () => {
    const owner = await person("Olga");
    const guest = await person("Gast");
    const folder = nodeSchema.parse(
      await (
        await call("/api/folders", {
          cookie: owner.cookie,
          ...json("POST", { name: "Team", parentId: null }),
        })
      ).json(),
    );
    await call(`/api/nodes/${folder.id}/shares`, {
      cookie: owner.cookie,
      ...json("PUT", { email: guest.email, role: "edit" }),
    });
    expect((await lock(owner.id, true)).status).toBe(200);
    expect((await call(`/api/nodes?parent=${folder.id}`, { cookie: guest.cookie })).status).toBe(200);
  });

  it("cannot be the admin's own: an admin does not lock themselves out", async () => {
    const reply = await lock(adaId, true);
    expect(reply.status).toBe(409);
    expect(await errorCode(reply)).toBe("lock_self");
    expect((await call("/api/nodes?parent=root", { cookie: ada })).status).toBe(200);
  });
});

describe("the admin role", () => {
  it("is passed on, and the last admin who is not locked keeps it", async () => {
    const lastAdmin = await startServer();
    try {
      const request = (path: string, cookie: string, init: RequestInit = {}) =>
        lastAdmin.app.request(path, {
          ...init,
          headers: { "content-type": "application/json", origin: SELF, cookie },
        });
      const first = await lastAdmin.signUp("Erste");
      const second = await lastAdmin.signUp("Zweite");
      const id = async (cookie: string) =>
        ((await (await request("/api/auth/get-session", cookie)).json()) as { user: { id: string } }).user.id;
      const [firstId, secondId] = [await id(first), await id(second)];
      const role = (target: string, value: string, cookie: string) =>
        request(`/api/admin/accounts/${target}/role`, cookie, json("PUT", { role: value }));
      const lockIt = (target: string, cookie: string) =>
        request(`/api/admin/accounts/${target}/lock`, cookie, json("PUT", { locked: true }));

      // Allein: Die Rolle bleibt.
      const alone = await role(firstId, "user", first);
      expect(alone.status).toBe(409);
      expect(await errorCode(alone)).toBe("last_admin");

      // Weitergegeben: Jetzt darf die Erste abgeben, und die Zweite ist die letzte.
      expect((await role(secondId, "admin", first)).status).toBe(200);
      expect((await role(firstId, "user", first)).status).toBe(200);
      const meAfter = meSchema.parse(await (await request("/api/me", first)).json());
      expect(meAfter.role).toBe("user");
      expect((await request("/api/admin/accounts", first)).status).toBe(403);
      expect(await errorCode(await role(secondId, "user", second))).toBe("last_admin");

      // Ein gesperrter Admin zählt nicht: Die Zweite sperrt die wieder ernannte Erste nicht weg,
      // wenn sie selbst gehen will.
      expect((await role(firstId, "admin", second)).status).toBe(200);
      expect((await lockIt(firstId, second)).status).toBe(200);
      expect(await errorCode(await role(secondId, "user", second))).toBe("last_admin");
    } finally {
      await lastAdmin.stop();
    }
  });
});

describe("the link to reset a password", () => {
  const resetPassword = (token: string, newPassword: string) =>
    call("/api/auth/reset-password", json("POST", { token, newPassword }));

  it("sets a new password once, signs out everywhere, and is kept only as a hash", async () => {
    const rita = await person("Rita");
    const reply = await resetLink(rita.id);
    expect(reply.status).toBe(201);
    const link = resetLinkSchema.parse(await reply.json());
    const hours = (Date.parse(link.expiresAt) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    const stored = server.db.select().from(verification).all();
    expect(JSON.stringify(stored)).not.toContain(link.token);

    expect((await resetPassword(link.token, "ein-neues-passwort")).status).toBe(200);
    expect((await signIn(rita.email)).status).toBe(401);
    expect((await signIn(rita.email, "ein-neues-passwort")).status).toBe(200);
    expect((await call("/api/nodes?parent=root", { cookie: rita.cookie })).status).toBe(401);

    const twice = await resetPassword(link.token, "noch-ein-passwort");
    expect(twice.status).toBe(400);
    expect(await codeOf(twice)).toBe("INVALID_TOKEN");
    expect((await signIn(rita.email, "noch-ein-passwort")).status).toBe(401);
  });

  it("cannot be redeemed with what the database keeps: someone who reads it resets nothing", async () => {
    const sina = await person("Sina");
    resetLinkSchema.parse(await (await resetLink(sina.id)).json());
    const [stored] = server.db.select().from(verification).where(eq(verification.value, sina.id)).all();
    const kept = stored?.identifier ?? "";
    for (const guess of [kept, kept.slice(kept.indexOf(":") + 1), kept.split(":").at(-1) ?? ""]) {
      const reply = await resetPassword(guess, "ein-neues-passwort");
      expect(reply.status).toBe(400);
    }
    expect((await signIn(sina.email)).status).toBe(200);
  });

  it("is void once it has run out", async () => {
    const paul = await person("Paul");
    const link = resetLinkSchema.parse(await (await resetLink(paul.id)).json());
    server.db
      .update(verification)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(verification.value, paul.id))
      .run();
    const reply = await resetPassword(link.token, "ein-neues-passwort");
    expect(reply.status).toBe(400);
    expect(await codeOf(reply)).toBe("INVALID_TOKEN");
    expect((await signIn(paul.email)).status).toBe(200);
  });

  it("ends the one made before it", async () => {
    const vera = await person("Vera");
    const older = resetLinkSchema.parse(await (await resetLink(vera.id)).json());
    const newer = resetLinkSchema.parse(await (await resetLink(vera.id)).json());
    expect((await resetPassword(older.token, "ein-neues-passwort")).status).toBe(400);
    expect((await resetPassword(newer.token, "ein-neues-passwort")).status).toBe(200);
  });

  it("is only for an account with a password (Annahme): one through Kontext alone has none", async () => {
    const kai = await person("Kai");
    server.db
      .delete(account)
      .where(and(eq(account.userId, kai.id), eq(account.providerId, "credential")))
      .run();
    const reply = await resetLink(kai.id);
    expect(reply.status).toBe(409);
    expect(await errorCode(reply)).toBe("no_password");
    expect(server.db.select().from(verification).where(eq(verification.value, kai.id)).all()).toEqual([]);
  });
});

describe("an admin who was locked or lost the role meanwhile", () => {
  // Zwei Admins, die sich zugleich gegenseitig sperren: Die zweite Änderung kommt von jemandem, der
  // zwischen der Prüfung der Rolle (requireAdmin) und der Transaktion gesperrt wurde.
  it("changes nothing more, so one admin who is not locked always stays", async () => {
    const one = await person("Eins");
    const two = await person("Zwei");
    expect((await setRole(one.id, "admin")).status).toBe(200);
    expect((await setRole(two.id, "admin")).status).toBe(200);
    expect(lockAs(server.db, one.id, two.id, true).ok).toBe(true);
    const late = lockAs(server.db, two.id, one.id, true);
    expect(late.ok || late.error.code).toBe("admin_only");
    const lateRole = setRoleAs(server.db, two.id, one.id, "user");
    expect(lateRole.ok || lateRole.error.code).toBe("admin_only");
    expect((await call("/api/nodes?parent=root", { cookie: one.cookie })).status).toBe(200);
  });
});

describe("migration 0010", () => {
  /** Die Migrationen bis `before` (ohne sie), wie sie eine Installation schon angewandt hat. */
  const databaseUpTo = async (dir: string, before: number) => {
    const folder = join(dir, "drizzle");
    await cp(join(import.meta.dirname, "../drizzle"), folder, { recursive: true });
    const journalPath = join(folder, "meta/_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    await writeFile(
      journalPath,
      JSON.stringify({ ...journal, entries: journal.entries.filter((e: { idx: number }) => e.idx < before) }),
    );
    const connection = connect(join(dir, "alt.db"));
    migrate(connection.db, { migrationsFolder: folder });
    return connection;
  };
  const tables = (db: ReturnType<typeof connect>["db"]) =>
    db.all<{ name: string }>(sql`select name from sqlite_master where type = 'table'`).map((row) => row.name);

  it("reaches a database on the state before it (0009_collab_journal applied) at its next start", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
    try {
      const connection = await databaseUpTo(dir, 10);
      const { db } = connection;
      expect(tables(db)).toContain("collab_sessions");
      expect(tables(db)).not.toContain("account_status");
      // In der Reihenfolge des Anlegens nicht die älteste zuerst.
      db.run(sql`insert into user (id, name, email, email_verified, created_at, updated_at) values
                 ('jung', 'Jung', 'jung@example.org', 0, 3000, 3000),
                 ('alt', 'Alt', 'alt@example.org', 0, 1000, 1000),
                 ('mittel', 'Mittel', 'mittel@example.org', 0, 2000, 2000)`);
      db.run(sql`insert into session (id, expires_at, token, created_at, updated_at, user_id) values
                 ('s1', 99999999, 't1', 5000, 5000, 'jung'),
                 ('s2', 99999999, 't2', 7000, 7000, 'jung')`);
      migrateDatabase(db);
      const rows = db.select().from(accountStatus).all();
      expect(rows.filter((row) => row.role === "admin").map((row) => row.userId)).toEqual(["alt"]);
      expect(rows.find((row) => row.userId === "jung")?.lastSignInAt?.getTime()).toBe(7000);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("runs with all the others on a new database, each once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
    try {
      const connection = connect(join(dir, "neu.db"));
      const { db } = connection;
      migrateDatabase(db);
      migrateDatabase(db);
      const journal = JSON.parse(
        await readFile(join(import.meta.dirname, "../drizzle/meta/_journal.json"), "utf8"),
      ) as { entries: unknown[] };
      const applied = db.all<{ n: number }>(sql`select count(*) as n from __drizzle_migrations`)[0]?.n;
      expect(applied).toBe(journal.entries.length);
      expect(tables(db)).toEqual(expect.arrayContaining(["account_status", "collab_sessions"]));
      // Ohne Konten macht sie niemanden zum Admin; das erste Konto wird es bei der Anmeldung.
      expect(db.select().from(accountStatus).all()).toEqual([]);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
