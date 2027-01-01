import { readFileSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FileNode,
  nodeSchema,
  type SignatureRequest,
  signatureRequestSchema,
  signingSchema,
} from "@schreibzeug/files-api";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, migrateDatabase } from "../src/db/database";
import { signatureRequests } from "../src/db/schema";
import { findSigning, recordSignature } from "../src/signing/requests";
import { startServer, type TestServer } from "./harness";

/**
 * Unterschreiben der Reihe nach (docs/internals/pdf-signatures.md, „Signatures from others“): Wer später dran ist, sieht
 * den Vorgang, unterschreibt aber erst, wenn alle vor ihm unterschrieben haben.
 */

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const SELF = "http://localhost";

let server: TestServer;
let owner: string;
beforeAll(async () => {
  server = await startServer();
  owner = await server.signUp("Olga");
});
afterAll(() => server?.stop());

type Headers = Record<string, string>;
const call = (path: string, headers: Headers = {}, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { ...headers, ...(init.headers as Headers) } });
const asUser = (cookie: string): Headers => ({ cookie, origin: SELF });
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const upload = async (name: string): Promise<FileNode> => {
  const form = new FormData();
  form.append("file", new File([formular as Uint8Array<ArrayBuffer>], name));
  return nodeSchema.parse(
    await (await call("/api/files", asUser(owner), { method: "POST", body: form })).json(),
  );
};

const field = { page: 0, x: 0.1, y: 0.8, width: 0.3, height: 0.08 };
const PEOPLE = ["Anna Berger", "Bernd Krause", "Clara Diehl"].map((name, index) => ({
  name,
  email: `person${index}@example.org`,
  fields: [{ ...field, y: 0.5 + index * 0.1 }],
}));

let files = 0;
const newRequest = async (body: object): Promise<SignatureRequest> => {
  files += 1;
  const file = await upload(`Reihe ${files}.pdf`);
  const response = await call(
    `/api/files/${file.id}/signature-requests`,
    asUser(owner),
    json("POST", { signers: PEOPLE, days: 7, version: file.version, ...body }),
  );
  expect(response.status).toBe(201);
  return signatureRequestSchema.parse(await response.json());
};

const tokenOf = (request: SignatureRequest, index: number) => request.signers[index]?.token ?? "";
const STROKES = [
  [
    { x: 10, y: 40 },
    { x: 200, y: 40 },
  ],
];
const sign = (token: string) =>
  call(`/api/sign/${token}/sign`, { origin: SELF }, json("POST", { strokes: STROKES }));
const waitingFor = async (token: string) =>
  signingSchema.parse(await (await call(`/api/sign/${token}`)).json()).waitingFor;

describe("signing in order", () => {
  it("lets a person sign only once everyone before them has", async () => {
    const request = await newRequest({ ordered: true });
    expect(request.ordered).toBe(true);
    expect(await waitingFor(tokenOf(request, 0))).toBe(0);
    expect(await waitingFor(tokenOf(request, 1))).toBe(1);
    expect(await waitingFor(tokenOf(request, 2))).toBe(2);

    const early = await sign(tokenOf(request, 2));
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({ error: { kind: "conflict" } });

    expect((await sign(tokenOf(request, 0))).status).toBe(200);
    expect(await waitingFor(tokenOf(request, 1))).toBe(0);
    expect(await waitingFor(tokenOf(request, 2))).toBe(1);
    expect((await sign(tokenOf(request, 2))).status).toBe(409);
    expect((await sign(tokenOf(request, 1))).status).toBe(200);
    const last = await sign(tokenOf(request, 2));
    expect(last.status).toBe(200);
    expect(await last.json()).toEqual({ completed: true });
  });

  // Die eigene Meldung kommt aus der frühen Prüfung in `signWithLink`, vor dem Setzen ins PDF.
  it("tells a person out of turn to wait until it is their turn", async () => {
    const request = await newRequest({ ordered: true });
    const early = await sign(tokenOf(request, 1));
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({
      error: {
        kind: "conflict",
        message: "Vor dir unterschreiben noch andere. Du kannst unterschreiben, sobald du an der Reihe bist.",
      },
    });
  });

  it("lets anyone decline at any time, which ends the request for all", async () => {
    const request = await newRequest({ ordered: true });
    const declined = await call(
      `/api/sign/${tokenOf(request, 2)}/decline`,
      { origin: SELF },
      json("POST", {}),
    );
    expect(declined.status).toBe(200);
    expect((await call(`/api/sign/${tokenOf(request, 0)}`)).status).toBe(404);
  });

  it("lets everyone sign in any order when the request is not ordered, as before", async () => {
    const request = await newRequest({});
    expect(request.ordered).toBe(false);
    expect(await waitingFor(tokenOf(request, 2))).toBe(0);
    expect((await sign(tokenOf(request, 2))).status).toBe(200);
  });

  // Auch wenn ein Weg die Prüfung beim Lesen ausließe: Festgehalten wird nur, wer an der Reihe ist.
  it("records no signature out of turn, even past the check when reading", async () => {
    const request = await newRequest({ ordered: true });
    const found = findSigning(server.db, tokenOf(request, 2), new Date());
    if (!found.ok) throw new Error("Der Link sollte gelten.");
    const previous = found.value.request.currentSha256;
    const recorded = recordSignature(
      server.db,
      {
        signing: { ...found.value, waitingFor: 0 },
        previous,
        next: previous,
        visitor: { ip: null, userId: null },
      },
      new Date(),
    );
    expect(recorded).toMatchObject({ ok: false, error: { kind: "conflict" } });
    expect(await waitingFor(tokenOf(request, 2))).toBe(2);
  });
});

describe("migration 0007", () => {
  it("keeps requests made before it unordered: everyone can still sign at once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
    try {
      const folder = join(dir, "drizzle");
      await cp(join(import.meta.dirname, "../drizzle"), folder, { recursive: true });
      const journalPath = join(folder, "meta/_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8"));
      const before = {
        ...journal,
        entries: journal.entries.filter((entry: { idx: number }) => entry.idx < 7),
      };
      await writeFile(journalPath, JSON.stringify(before));
      const connection = connect(join(dir, "alt.db"));
      const { db } = connection;
      migrate(db, { migrationsFolder: folder });
      const expires = Date.now() + 7 * 86_400_000;
      db.run(sql`insert into user (id, name, email, email_verified, created_at, updated_at)
                 values ('u1', 'Alt', 'alt@example.org', 0, 0, 0)`);
      db.run(sql`insert into nodes (id, kind, owner_id, parent_id, name, name_key, mime, size, version, created_at, updated_at)
                 values ('n1', 'file', 'u1', null, 'Alt.pdf', 'alt.pdf', 'application/pdf', 1, 1, 0, 0)`);
      db.run(sql`insert into signature_requests (id, file_id, created_by, version, base_sha256, current_sha256, created_at, expires_at)
                 values ('r1', 'n1', 'u1', 1, 'a', 'a', 0, ${expires})`);
      db.run(sql`insert into signature_signers (id, request_id, position, name, email, token)
                 values ('s0', 'r1', 0, 'Anna', 'a@example.org', 'alt-0'),
                        ('s1', 'r1', 1, 'Bernd', 'b@example.org', 'alt-1')`);
      migrateDatabase(db);
      expect(db.select({ ordered: signatureRequests.ordered }).from(signatureRequests).all()).toEqual([
        { ordered: false },
      ]);
      const second = findSigning(db, "alt-1", new Date());
      expect(second.ok && second.value.waitingFor).toBe(0);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
