import { join } from "node:path";
import { managedAccountSchema, nodeSchema } from "@schreibzeug/files-api";
import { eq } from "drizzle-orm";
import type { UpgradeWebSocket } from "hono/ws";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBearer } from "../src/auth/bearer";
import { createBlobStore } from "../src/blobs";
import { createHub } from "../src/collab/hub";
import { createJournal, type Journal, NO_JOURNAL } from "../src/collab/journal";
import { SOCKET_CLOSE } from "../src/collab/limits";
import type { Database } from "../src/db/database";
import { collabChanges, collabSessions } from "../src/db/schema";
import { roleOf } from "../src/files/access";
import { signWithLink } from "../src/signing/flow";
import { json, type Person, STROKES, type Steps, stepsOn } from "./account-harness";
import { startServer, type TestServer } from "./harness";
import { change } from "./journal-harness";
import { letIn } from "./switching";

/**
 * Ein Konto löschen, während jemand arbeitet: offene Editoren an den Dateien, eine Unterschrift, die
 * gerade ins PDF gesetzt wird, und dieselbe Person, die über Kontext wiederkommt.
 */
const ISSUER = "https://kontext.example.org/api/auth";
const AUDIENCE = "https://dokumente.example.org";

let server: TestServer;
let steps: Steps;
let ada: Person;
let db: Database;
let kontextToken: (claims: Record<string, unknown>) => Promise<string>;
/** Was das Journal der Zusammenarbeit als Fehler meldet; es darf dabei nichts sein. */
const journalErrors: unknown[] = [];

/** Das Journal auf der Datenbank des Testservers, die es erst nach dem Hub gibt. */
const lateJournal = (): Journal => {
  let made: Journal | undefined;
  const journal = () => {
    made ??= createJournal(db, (...args) => journalErrors.push(args));
    return made;
  };
  return {
    load: NO_JOURNAL.load,
    discard: (...args) => journal().discard(...args),
    start: (...args) => journal().start(...args),
    record: (...args) => journal().record(...args),
    left: (...args) => journal().left(...args),
    end: (...args) => journal().end(...args),
    forget: (...args) => journal().forget(...args),
  };
};

const hub = createHub({
  journal: lateJournal(),
  access: async (fileId, userId) => {
    const found = roleOf(db, userId, fileId);
    return found?.node.kind === "file" && found.node.version !== null
      ? { version: found.node.version, role: found.role }
      : null;
  },
});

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
  const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
  server = await startServer({
    collab: { hub, upgradeWebSocket },
    pendingShares: true,
    bearer: (database, onSessionsEnded) =>
      createBearer({
        db: database,
        issuer: ISSUER,
        audience: AUDIENCE,
        clientId: "schreibzeug",
        providerId: "oidc",
        keys,
        onSessionsEnded,
      }),
  });
  db = server.db;
  steps = stepsOn(server);
  ada = await steps.person("Ada");
});
afterAll(() => server?.stop());

/** Lässt die Prüfungen der offenen Verbindungen zu Ende laufen. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

/** Ein Editor der Person an der Datei: am Relay und als Tab, der Aufträge annimmt. */
const openEditor = async (who: Person, fileId: string) => {
  const closed: number[] = [];
  const messages: Array<Record<string, unknown>> = [];
  const close = (code: number) => closed.push(code);
  const id = (await hub.open(
    fileId,
    { id: who.id, name: who.name },
    (m) => messages.push(m),
    close,
  )) as string;
  hub.message(id, { type: "auth", user: { id: who.id } });
  letIn(hub, fileId);
  const tab: number[] = [];
  server.agent.join(who.id, fileId, () => {}, { close: (code) => tab.push(code) });
  return { id, closed, messages, tab };
};

describe("open editors", () => {
  it("of a deleted file close for everyone, and nothing of the session stays", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const file = await steps.upload(ben, "Gemeinsam.txt", "x");
    await steps.share(ben, file.id, clara);
    const bens = await openEditor(ben, file.id);
    const claras = await openEditor(clara, file.id);
    // Nicht gespeicherte Änderungen: Sonst hielte die Sitzung sie noch eine Stunde im Speicher.
    hub.message(claras.id, change(["geheim"]));

    expect((await steps.deleteAll(ada, ben.id)).status).toBe(200);
    await settled();

    expect(bens.closed).toEqual([SOCKET_CLOSE.signedOut]);
    expect(bens.tab).toEqual([SOCKET_CLOSE.signedOut]);
    expect(claras.closed).toEqual([SOCKET_CLOSE.revoked]);
    expect(claras.tab).toEqual([SOCKET_CLOSE.revoked]);
    expect(hub.session(file.id)).toBeUndefined();
    expect(db.select().from(collabSessions).where(eq(collabSessions.fileId, file.id)).all()).toEqual([]);
    expect(journalErrors).toEqual([]);
  });

  it("of a transferred file stay open for the others, with what is not saved yet", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const dora = await steps.person("Dora");
    const file = await steps.upload(ben, "Gemeinsam.txt", "x");
    await steps.share(ben, file.id, clara);
    const bens = await openEditor(ben, file.id);
    const claras = await openEditor(clara, file.id);
    hub.message(bens.id, change(["von Ben"]));

    expect((await steps.transferTo(ada, ben.id, dora.id)).status).toBe(200);
    await settled();

    expect(bens.closed).toEqual([SOCKET_CLOSE.signedOut]);
    expect([claras.closed, claras.tab]).toEqual([[], []]);
    hub.message(claras.id, change(["von Clara"]));
    expect(hub.session(file.id)?.changes.map(({ change: said }) => said)).toEqual([
      '"von Ben"',
      '"von Clara"',
    ]);
    expect(db.select().from(collabChanges).where(eq(collabChanges.fileId, file.id)).all()).toHaveLength(2);
    // Dora, der die Datei jetzt gehört, kommt in dieselbe Sitzung.
    const doras = await openEditor(dora, file.id);
    expect(doras.messages.find(({ type }) => type === "authChanges")?.changes).toHaveLength(2);
    expect(journalErrors).toEqual([]);
  });

  it("of the account in someone else's file close, and the others keep working", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const file = await steps.upload(clara, "Claras.txt", "x");
    await steps.share(clara, file.id, ben);
    const bens = await openEditor(ben, file.id);
    const claras = await openEditor(clara, file.id);
    expect((await steps.deleteAll(ada, ben.id)).status).toBe(200);
    await settled();
    expect(bens.closed).toEqual([SOCKET_CLOSE.signedOut]);
    expect(claras.closed).toEqual([]);
  });
});

describe("a signature in flight", () => {
  /** Unterschreibt, und bevor das PDF gelesen ist, geschieht `meanwhile`. */
  const signWhile = (token: string, meanwhile: () => unknown) => {
    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    const deps = {
      serverSignature: server.serverSignature,
      db,
      blobs: {
        ...blobs,
        get: async (sha256: string) => {
          await meanwhile();
          return blobs.get(sha256);
        },
      },
    };
    return signWithLink(deps, token, { strokes: STROKES }, { ip: null, userId: null }, () => new Date());
  };

  it("lands beside the original with the new owner when the files change hands meanwhile", async () => {
    const ben = await steps.person("Ben");
    const clara = await steps.person("Clara");
    const { token } = await steps.signatureRequest(ben, "Vertrag.pdf");
    const signed = await signWhile(token, () => steps.transferTo(ada, ben.id, clara.id));
    expect(signed).toEqual({ ok: true, value: { completed: true, mails: [] } });
    const [folder] = await steps.children(clara);
    expect((await steps.children(clara, folder?.id)).map(({ name }) => name).sort()).toEqual([
      "Vertrag (unterschrieben).pdf",
      "Vertrag.pdf",
    ]);
  });

  it("lands where the original is by then, under its new name", async () => {
    const ben = await steps.person("Ben");
    const folder = await steps.folder(ben, "Abgelegt");
    const { file, token } = await steps.signatureRequest(ben, "Vertrag.pdf");
    const signed = await signWhile(token, () =>
      steps.call(
        `/api/nodes/${file.id}`,
        ben,
        json("PATCH", { name: "Mietvertrag.pdf", parentId: folder.id }),
      ),
    );
    expect(signed).toEqual({ ok: true, value: { completed: true, mails: [] } });
    expect((await steps.children(ben, folder.id)).map(({ name }) => name).sort()).toEqual([
      "Mietvertrag (unterschrieben).pdf",
      "Mietvertrag.pdf",
    ]);
  });

  it("is refused when the file is deleted meanwhile", async () => {
    const ben = await steps.person("Ben");
    const { token } = await steps.signatureRequest(ben, "Vertrag.pdf");
    const signed = await signWhile(token, () => steps.deleteAll(ada, ben.id));
    // Der zweite Anlauf findet den Vorgang nicht mehr: dieselbe Antwort wie für jeden ungültigen Link.
    expect(signed.ok || signed.error.code).toBe("signing_link_invalid");
  });
});

describe("the same person coming back through Kontext", () => {
  it("gets a new, empty, ordinary account: nothing of the old one, and only what is shared anew", async () => {
    const claims = { sub: "k-ina", email: "ina@example.org", name: "Ina" };
    const as = async (path: string) =>
      server.app.request(path, { headers: { authorization: `Bearer ${await kontextToken(claims)}` } });
    const list = async () =>
      managedAccountSchema.array().parse(await (await steps.call("/api/admin/accounts", ada)).json());
    expect((await as("/api/nodes?parent=root")).status).toBe(200);
    const before = (await list()).find(({ email }) => email === claims.email);
    await steps.call(`/api/admin/accounts/${before?.id}/role`, ada, json("PUT", { role: "admin" }));
    await steps.call(`/api/admin/accounts/${before?.id}/lock`, ada, json("PUT", { locked: true }));
    const clara = await steps.person("Clara");
    const old = await steps.upload(clara, "Vorher geteilt.txt", "x");
    const inaAccount = { name: "Ina", id: before?.id ?? "", email: claims.email, cookie: "" };
    await steps.share(clara, old.id, inaAccount);

    expect((await steps.deleteAll(ada, before?.id ?? "")).status).toBe(200);
    const fresh = await steps.upload(clara, "Danach geteilt.txt", "x");
    await steps.share(clara, fresh.id, inaAccount);

    expect((await as("/api/nodes?parent=root")).status).toBe(200);
    const after = (await list()).find(({ email }) => email === claims.email);
    expect(after?.id).not.toBe(before?.id);
    expect(after).toMatchObject({ role: "user", locked: false, usedBytes: 0 });
    const shared = (await (await as("/api/shared")).json()) as unknown[];
    expect(shared.map((node) => nodeSchema.loose().parse(node).name)).toEqual(["Danach geteilt.txt"]);
  });
});
