import { type SignatureRequest, signatureRequestSchema } from "@schreibzeug/files-api";
import { formular } from "@schreibzeug/pdf-sign/testing/pdfs";
import { eq } from "drizzle-orm";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBearer } from "../src/auth/bearer";
import { createToken } from "../src/auth/tokens";
import { signatureRequests, user } from "../src/db/schema";

import { startServer, type TestServer } from "./harness";

/**
 * Vorgänge für den Server von Kontext (#81, Schritt 4): Er liest sie mit einem Token für die Person, die
 * angefordert hat, und verschickt die Links. Ein Link berechtigt zum Unterschreiben, also sieht ihn nur,
 * wer den Vorgang auch anlegen dürfte.
 */

const ISSUER = "https://kontext.example.org/api/auth";
const AUDIENCE = "https://dokumente.example.org";

let server: TestServer;
/** Ein Token, wie Kontext es für eine Person ausstellt. */
let kontextToken: (person: string) => Promise<string>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "EdDSA" }] });
  kontextToken = (person) =>
    new SignJWT({ sub: `kontext-${person}`, email: `${person}@example.org`, email_verified: true })
      .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  server = await startServer({
    bearer: (db) =>
      createBearer({
        db,
        issuer: ISSUER,
        audience: AUDIENCE,
        clientId: "schreibzeug",
        providerId: "oidc",
        keys,
      }),
  });
});
afterAll(() => server?.stop());

const call = (token: string, path: string, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });

const upload = async (token: string, name: string) => {
  const form = new FormData();
  form.append("file", new File([formular as Uint8Array<ArrayBuffer>], name));
  const response = await call(token, "/api/files", { method: "POST", body: form });
  return (await response.json()) as { id: string; version: number };
};
const newRequest = async (
  token: string,
  name: string,
  signers = ["Clara Diehl"],
): Promise<SignatureRequest> => {
  const file = await upload(token, name);
  const response = await call(token, `/api/files/${file.id}/signature-requests`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: file.version,
      days: 7,
      signers: signers.map((signer) => ({
        name: signer,
        email: `${signer.split(" ")[0]?.toLowerCase()}@example.org`,
        fields: [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }],
      })),
    }),
  });
  return signatureRequestSchema.parse(await response.json());
};
const listed = async (token: string) =>
  signatureRequestSchema.array().parse(await (await call(token, "/api/signature-requests")).json());

describe("signature requests for Kontext's server", () => {
  it("reads one request by the id the app reports: people, links, state and deadline", async () => {
    const olga = await kontextToken("olga");
    const request = await newRequest(olga, "Vertrag.pdf");
    const response = await call(olga, `/api/signature-requests/${request.id}`);
    expect(response.status).toBe(200);
    const read = signatureRequestSchema.parse(await response.json());
    expect(read).toEqual(request);
    expect(read).toMatchObject({
      status: "open",
      signers: [{ name: "Clara Diehl", email: "clara@example.org", status: "pending" }],
    });
    expect(Date.parse(read.expiresAt)).toBeGreaterThan(Date.now());
    // Der Link aus der Antwort ist der, der gilt.
    expect((await server.app.request(`/api/sign/${read.signers[0]?.token}`)).status).toBe(200);
  });

  it("lists the person's requests over all their files, newest first, without those in the trash", async () => {
    const paul = await kontextToken("paul");
    const first = await newRequest(paul, "Eins.pdf");
    const second = await newRequest(paul, "Zwei.pdf");
    const gone = await newRequest(paul, "Drei.pdf");
    await call(paul, `/api/nodes/${gone.fileId}/trash`, { method: "POST" });
    expect((await listed(paul)).map(({ id }) => id)).toEqual([second.id, first.id]);
  });

  it("lists at most the newest hundred", async () => {
    const vera = await kontextToken("vera");
    const { id } = await newRequest(vera, "Viele.pdf");
    const row = server.db.select().from(signatureRequests).where(eq(signatureRequests.id, id)).get();
    if (!row) throw new Error("Kein Vorgang.");
    const older = Array.from({ length: 100 }, (_, index) => ({
      ...row,
      id: crypto.randomUUID(),
      createdAt: new Date(row.createdAt.getTime() - 1000 * (index + 1)),
    }));
    server.db.insert(signatureRequests).values(older).run();
    const requests = await listed(vera);

    expect(requests).toHaveLength(100);
    expect(requests[0]?.id).toBe(id);
  });

  it("reads a request past its deadline as expired, by its id and in the list", async () => {
    const nora = await kontextToken("nora");
    const { id } = await newRequest(nora, "Frist.pdf");
    server.db
      .update(signatureRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(signatureRequests.id, id))
      .run();
    const one = await call(nora, `/api/signature-requests/${id}`);
    expect(signatureRequestSchema.parse(await one.json()).status).toBe("expired");
    expect((await listed(nora)).map(({ status }) => status)).toEqual(["expired"]);
  });

  it("shows no one else a request, not even that it exists, also not someone the file is shared with", async () => {
    const olga = await kontextToken("olga");
    const request = await newRequest(olga, "Geteilt.pdf");
    const edith = await kontextToken("edith");
    expect(await listed(edith)).toEqual([]);
    const shared = await call(olga, `/api/nodes/${request.fileId}/shares`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "edith@example.org", role: "edit" }),
    });
    expect(shared.ok).toBe(true);
    expect(await listed(edith)).toEqual([]);
    const foreign = await call(edith, `/api/signature-requests/${request.id}`);
    const missing = await call(edith, `/api/signature-requests/${crypto.randomUUID()}`);
    expect([foreign.status, missing.status]).toEqual([404, 404]);
    expect(await foreign.json()).toEqual(await missing.json());
    for (const path of ["/api/signature-requests", `/api/signature-requests/${request.id}`])
      expect((await server.app.request(path)).status).toBe(401);
  });

  it("gives the links to a key that may write, not to one that only reads", async () => {
    const olga = await kontextToken("olga");
    const request = await newRequest(olga, "Schluessel.pdf");
    const owner = server.db.select().from(user).where(eq(user.email, "olga@example.org")).get();
    const key = (scope: "read" | "write") =>
      createToken(server.db, owner?.id ?? "", { name: scope, scope, days: 30 }).token;
    for (const path of ["/api/signature-requests", `/api/signature-requests/${request.id}`]) {
      const refused = await call(key("read"), path);
      expect(refused.status).toBe(403);
      expect(await refused.text()).not.toContain(request.signers[0]?.token);
      expect((await call(key("write"), path)).status).toBe(200);
    }
  });

  /** Lehnt über den Link ab, wie die Seite zum Unterschreiben. */
  const decline = (request: SignatureRequest, body: { reason?: string }) =>
    server.app.request(`/api/sign/${request.signers[0]?.token}/decline`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify(body),
    });

  it("gives the reason for declining to the file's owner, as it was written, and to no one else (#730)", async () => {
    const olga = await kontextToken("olga");
    const request = await newRequest(olga, "Abgelehnt.pdf", ["Clara Diehl", "Dora Engel"]);
    expect(request.signers[0]?.declineReason).toBeNull();
    const reason = "Der Preis stimmt nicht.\n<b>§ 3</b> & „王“ bitte ändern. 🙂";
    const declined = await decline(request, { reason });
    expect(declined.status).toBe(200);
    expect(await declined.json()).toEqual({ declined: true });

    const path = `/api/signature-requests/${request.id}`;
    const one = signatureRequestSchema.parse(await (await call(olga, path)).json());
    expect(one.signers[0]?.declineReason).toBe(reason);
    const inFile = await call(olga, `/api/files/${request.fileId}/signature-requests`);
    expect(signatureRequestSchema.array().parse(await inFile.json())).toEqual([one]);
    expect((await listed(olga)).find(({ id }) => id === request.id)).toEqual(one);

    // Mit Edith ist die Datei geteilt; Dora Engel sollte auch unterschreiben und hat ihren Link.
    const edith = await kontextToken("edith");
    expect(await listed(edith)).toEqual([]);
    const shared = await call(olga, `/api/nodes/${request.fileId}/shares`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "edith@example.org", role: "edit" }),
    });
    expect(shared.ok).toBe(true);
    expect((await call(edith, `/api/files/${request.fileId}/content`)).status).toBe(200);
    for (const [answer, status] of [
      [await call(edith, path), 404],
      [await call(edith, `/api/files/${request.fileId}/signature-requests`), 403],
      [await call(edith, `${path}/events`), 404],
      [await call(edith, "/api/signature-requests"), 200],
      [await server.app.request(`/api/sign/${request.signers[0]?.token}`), 404],
      [await server.app.request(`/api/sign/${request.signers[1]?.token}`), 404],
      // Auch der Eigentümer liest ihn nicht im Protokoll: Dort steht, was im Prüfbericht stehen könnte.
      [await call(olga, `${path}/events`), 200],
    ] as const) {
      expect(answer.status).toBe(status);
      expect(await answer.text()).not.toContain("Preis");
    }
  });

  it("has no reason where none was written (#730)", async () => {
    const olga = await kontextToken("olga");
    for (const [index, body] of [{}, { reason: "" }, { reason: " \n " }].entries()) {
      const request = await newRequest(olga, `Ohne Grund ${index}.pdf`);
      expect((await decline(request, body)).status).toBe(200);
      const read = await call(olga, `/api/signature-requests/${request.id}`);
      expect(signatureRequestSchema.parse(await read.json()).signers[0]).toMatchObject({
        status: "declined",
        declineReason: null,
      });
    }
  });
});
