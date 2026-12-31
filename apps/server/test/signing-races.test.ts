import { readFileSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FileNode,
  nodeSchema,
  type SignatureRequest,
  signatureRequestSchema,
} from "@schreibzeug/files-api";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BlobStore, createBlobStore } from "../src/blobs";
import { connect, migrateDatabase } from "../src/db/database";
import { nodes, signatureRequests, signatureSigners, versions } from "../src/db/schema";
import { declineWithLink, signWithLink } from "../src/signing/flow";
import { startServer, type TestServer } from "./harness";

/**
 * Was zwischen dem Lesen eines Links und dem Festhalten seiner Unterschrift geschehen kann: Das
 * Setzen ins PDF wartet, und in der Zeit kann die Datei in den Papierkorb gehen, der Vorgang enden
 * oder derselbe Link noch einmal abgeben. Dazu die Migration über einer vorhandenen Datenbank.
 */

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const SELF = "http://localhost";
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];

let server: TestServer;
let owner: string;
let blobs: BlobStore;
beforeAll(async () => {
  server = await startServer();
  owner = await server.signUp("Olga");
  blobs = createBlobStore(join(server.dataDir, "blobs"));
});
afterAll(() => server?.stop());

const call = (path: string, init: RequestInit = {}) =>
  server.app.request(path, {
    ...init,
    headers: { cookie: owner, origin: SELF, "content-type": "application/json" },
  });

const SIGNERS = [
  {
    name: "Anna",
    email: "anna@example.org",
    fields: [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }],
  },
  {
    name: "Bernd",
    email: "bernd@example.org",
    fields: [{ page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.08 }],
  },
];

const newRequest = async (name: string, signers = SIGNERS) => {
  const form = new FormData();
  form.append("file", new File([formular as Uint8Array<ArrayBuffer>], name));
  const uploaded = await server.app.request("/api/files", {
    method: "POST",
    headers: { cookie: owner, origin: SELF },
    body: form,
  });
  const file: FileNode = nodeSchema.parse(await uploaded.json());
  const created = await call(`/api/files/${file.id}/signature-requests`, {
    method: "POST",
    body: JSON.stringify({ signers, days: 7, version: file.version }),
  });
  const request: SignatureRequest = signatureRequestSchema.parse(await created.json());
  return { file, request };
};

/** Ein Blob-Speicher, der beim ersten Lesen etwas tut: so wie es während des Wartens geschehen kann. */
const meanwhile = (action: () => unknown): BlobStore => {
  let done = false;
  return {
    ...blobs,
    get: async (sha256) => {
      const bytes = await blobs.get(sha256);
      if (!done) {
        done = true;
        await action();
      }
      return bytes;
    },
  };
};

const trash = async (file: FileNode) => {
  const response = await call(`/api/nodes/${file.id}/trash`, { method: "POST" });
  if (!response.ok) throw new Error(`Papierkorb: ${response.status}`);
};

const tokenOf = (request: SignatureRequest, index: number) => request.signers[index]?.token ?? "";

const stateOf = (requestId: string) =>
  server.db.select().from(signatureRequests).where(eq(signatureRequests.id, requestId)).get();

const VISITOR = { ip: null, userId: null };

describe("a signature in flight", () => {
  it("is not recorded when the file goes into the trash meanwhile", async () => {
    const { file, request } = await newRequest("Papierkorb-Wettlauf.pdf");
    const before = stateOf(request.id)?.currentSha256;
    const deps = {
      serverSignature: server.serverSignature,
      db: server.db,
      blobs: meanwhile(() => trash(file)),
    };
    const result = await signWithLink(
      deps,
      tokenOf(request, 0),
      { strokes: STROKES },
      VISITOR,
      () => new Date(),
    );
    expect(result.ok).toBe(false);
    expect(stateOf(request.id)?.currentSha256).toBe(before);
    const signer = server.db
      .select()
      .from(signatureSigners)
      .where(eq(signatureSigners.token, tokenOf(request, 0)))
      .get();
    expect(signer?.status).toBe("pending");
  });

  it("does not complete the request into a new file while the original is in the trash", async () => {
    const one = [SIGNERS[0] as (typeof SIGNERS)[number]];
    const { file, request } = await newRequest("Papierkorb-Ende.pdf", one);
    const deps = {
      serverSignature: server.serverSignature,
      db: server.db,
      blobs: meanwhile(() => trash(file)),
    };
    const result = await signWithLink(
      deps,
      tokenOf(request, 0),
      { strokes: STROKES },
      VISITOR,
      () => new Date(),
    );
    expect(result.ok).toBe(false);
    expect(stateOf(request.id)).toMatchObject({ status: "open", resultFileId: null });
  });

  it("is not recorded when the owner cancels meanwhile", async () => {
    const { request } = await newRequest("Abbruch-Wettlauf.pdf");
    const before = stateOf(request.id)?.currentSha256;
    const deps = {
      serverSignature: server.serverSignature,
      db: server.db,
      blobs: meanwhile(() =>
        server.db
          .update(signatureRequests)
          .set({ status: "cancelled" })
          .where(eq(signatureRequests.id, request.id))
          .run(),
      ),
    };
    const result = await signWithLink(
      deps,
      tokenOf(request, 0),
      { strokes: STROKES },
      VISITOR,
      () => new Date(),
    );
    expect(result.ok).toBe(false);
    expect(stateOf(request.id)?.currentSha256).toBe(before);
  });

  it("is not recorded when someone else declines meanwhile", async () => {
    const { request } = await newRequest("Ablehnung-Wettlauf.pdf");
    const deps = {
      serverSignature: server.serverSignature,
      db: server.db,
      blobs: meanwhile(() =>
        declineWithLink({ db: server.db, blobs }, tokenOf(request, 1), {}, VISITOR, new Date()),
      ),
    };
    const result = await signWithLink(
      deps,
      tokenOf(request, 0),
      { strokes: STROKES },
      VISITOR,
      () => new Date(),
    );
    expect(result.ok).toBe(false);
    expect(stateOf(request.id)?.status).toBe("declined");
  });

  it("counts once when the same link signs twice at the same time", async () => {
    const { request } = await newRequest("Doppelt.pdf");
    const deps = { serverSignature: server.serverSignature, db: server.db, blobs };
    const [first, second] = await Promise.all([
      signWithLink(deps, tokenOf(request, 0), { strokes: STROKES }, VISITOR, () => new Date()),
      signWithLink(deps, tokenOf(request, 0), { strokes: STROKES }, VISITOR, () => new Date()),
    ]);
    expect([first.ok, second.ok].sort()).toEqual([false, true]);
    expect(stateOf(request.id)?.status).toBe("open");
  });

  it("takes the time anew when it puts a signature onto one that came in between", async () => {
    const { request } = await newRequest("Uhr.pdf");
    const at = (seconds: number) => new Date(Date.now() + seconds * 1000);
    const [early, between, late] = [at(0), at(5), at(6)] as [Date, Date, Date];
    const deps = { serverSignature: server.serverSignature, db: server.db };
    const signAs = (index: number, clock: () => Date, store: BlobStore) =>
      signWithLink({ ...deps, blobs: store }, tokenOf(request, index), { strokes: STROKES }, VISITOR, clock);
    const times = [early, late];
    // Während die erste Unterschrift ins PDF kommt, unterschreibt die zweite Person.
    const slow = meanwhile(() => signAs(1, () => between, blobs));
    expect(await signAs(0, () => times.shift() ?? late, slow)).toMatchObject({ ok: true });
    const signers = server.db
      .select()
      .from(signatureSigners)
      .where(eq(signatureSigners.requestId, request.id))
      .all();
    expect(signers.map((signer) => [signer.position, signer.signedAt?.getTime()])).toEqual([
      [0, late.getTime()],
      [1, between.getTime()],
    ]);
  });

  it("completes once when the last two people sign at the same time", async () => {
    const { request } = await newRequest("Zugleich.pdf");
    const deps = { serverSignature: server.serverSignature, db: server.db, blobs };
    const results = await Promise.all([
      signWithLink(deps, tokenOf(request, 0), { strokes: STROKES }, VISITOR, () => new Date()),
      signWithLink(deps, tokenOf(request, 1), { strokes: STROKES }, VISITOR, () => new Date()),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    const done = stateOf(request.id);
    expect(done?.status).toBe("completed");
    const created = server.db
      .select()
      .from(nodes)
      .where(eq(nodes.name, "Zugleich (unterschrieben).pdf"))
      .all();
    expect(created).toHaveLength(1);
    const version = server.db
      .select()
      .from(versions)
      .where(eq(versions.fileId, created[0]?.id ?? ""))
      .get();
    expect(version?.sha256).toBe(done?.currentSha256);
  });
});

describe("migration 0006", () => {
  it("adds the tables over a database that already holds files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
    try {
      const folder = join(dir, "drizzle");
      await cp(join(import.meta.dirname, "../drizzle"), folder, { recursive: true });
      const journalPath = join(folder, "meta/_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8"));
      const before = {
        ...journal,
        entries: journal.entries.filter((entry: { idx: number }) => entry.idx < 6),
      };
      await writeFile(journalPath, JSON.stringify(before));
      const connection = connect(join(dir, "alt.db"));
      migrate(connection.db, { migrationsFolder: folder });
      const userId = "u1";
      connection.db.run(
        sql`insert into user (id, name, email, email_verified, created_at, updated_at)
            values (${userId}, 'Alt', 'alt@example.org', 0, 0, 0)`,
      );
      connection.db
        .insert(nodes)
        .values({
          kind: "file",
          ownerId: userId,
          parentId: null,
          name: "Alt.pdf",
          nameKey: "alt.pdf",
          mime: "application/pdf",
          size: 1,
          version: 1,
        })
        .run();
      migrateDatabase(connection.db);
      expect(connection.db.select().from(nodes).all()).toHaveLength(1);
      expect(connection.db.select().from(signatureRequests).all()).toEqual([]);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
