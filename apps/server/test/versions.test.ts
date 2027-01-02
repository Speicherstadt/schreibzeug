import { readFileSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeSchema, type Share, versionSchema } from "@schreibzeug/files-api";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { collectBlobs } from "../src/blob-collection";
import { createBlobStore } from "../src/blobs";
import { connect, migrateDatabase } from "../src/db/database";
import { versions } from "../src/db/schema";
import { diskSpace } from "../src/disk";
import { listVersions } from "../src/files/repository";
import { MAX_UPLOAD_BYTES, startServer, type TestServer } from "./harness";
import { tokenFor } from "./mcp-client";

let server: TestServer;
let owner: string;
let guest: string;
let editor: string;
beforeAll(async () => {
  server = await startServer();
  owner = await server.signUp("Vera");
  guest = await server.signUp("Gast");
  editor = await server.signUp("Emil");
});
afterAll(() => server?.stop());

const DAY = 24 * 60 * 60 * 1000;

const call = (path: string, cookie: string, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { cookie, ...init.headers } });

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const upload = async (name: string, text: string) => {
  const form = new FormData();
  form.append("file", new File([text], name, { type: "text/plain" }));
  const reply = await call("/api/files", owner, { method: "POST", body: form });
  expect(reply.status, await reply.clone().text()).toBe(201);
  return nodeSchema.parse(await reply.json());
};

const save = (id: string, text: string) =>
  call(`/api/files/${id}/content`, owner, { method: "PUT", body: text });

const numbers = async (id: string) =>
  versionSchema
    .array()
    .parse(await (await call(`/api/files/${id}/versions`, owner)).json())
    .map((version) => [version.number, version.kept]);

const HOUR = 60 * 60 * 1000;

/** Moves a version back in time, to the middle of the hour `days` ago, as if it had been saved then. */
const age = (fileId: string, number: number, days: number) =>
  server.db
    .update(versions)
    .set({ createdAt: new Date(Math.floor((Date.now() - days * DAY) / HOUR) * HOUR + HOUR / 2) })
    .where(and(eq(versions.fileId, fileId), eq(versions.number, number)))
    .run();

describe("versions", () => {
  it("thins out older versions after a save, and keeps a kept one", async () => {
    const file = await upload("Angebot.txt", "eins");
    await save(file.id, "zwei");
    await save(file.id, "drei");
    // Three versions within one hour, three days ago: only the newest of that hour would stay.
    for (const number of [1, 2, 3]) age(file.id, number, 3);
    const kept = await call(`/api/files/${file.id}/versions/1`, owner, json("PATCH", { kept: true }));
    expect(versionSchema.parse(await kept.json())).toMatchObject({ number: 1, kept: true });

    expect((await save(file.id, "vier")).status).toBe(200);
    expect(await numbers(file.id)).toEqual([
      [4, false],
      [3, false],
      [1, true],
    ]);
  });

  it("keeps every version with SCHREIBZEUG_VERSIONS=all", async () => {
    const { auth, db, dataDir, serverSignature } = server;
    const app = createApp({
      auth,
      db,
      serverSignature,
      logSigningIp: false,
      dataDir,
      blobs: createBlobStore(join(dataDir, "blobs")),
      maxUploadBytes: MAX_UPLOAD_BYTES,
      disk: diskSpace(dataDir),
      versionPolicy: "all",
    });
    const file = await upload("Alles.txt", "eins");
    await save(file.id, "zwei");
    for (const number of [1, 2]) age(file.id, number, 3);
    const saved = await app.request(`/api/files/${file.id}/content`, {
      method: "PUT",
      headers: { cookie: owner },
      body: "drei",
    });
    expect(saved.status).toBe(200);
    expect((await numbers(file.id)).map(([number]) => number)).toEqual([3, 2, 1]);
  });

  it("lets only those who may edit keep a version", async () => {
    const file = await upload("Nur lesen.txt", "eins");
    await call(
      `/api/nodes/${file.id}/shares`,
      owner,
      json("PUT", { email: "gast@example.org", role: "view" }),
    );
    const reply = await call(`/api/files/${file.id}/versions/1`, guest, json("PATCH", { kept: true }));
    expect(reply.status).toBe(403);
    expect(
      (await call(`/api/files/${file.id}/versions/9`, owner, json("PATCH", { kept: true }))).status,
    ).toBe(404);
  });

  it("collects the bytes of thinned-out versions once they are old", async () => {
    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    const file = await upload("Entwurf.txt", "nur in einer alten Version");
    await save(file.id, "jetzt");
    // Both in one hour three days ago: the next save drops the older one.
    age(file.id, 1, 3);
    age(file.id, 2, 3);
    await save(file.id, "neuer");
    expect((await numbers(file.id)).map(([number]) => number)).not.toContain(1);

    // Young blobs stay; an hour and more later the one without a version goes.
    expect((await collectBlobs(server.db, blobs, new Date())).blobsRemoved).toBe(0);
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    expect((await collectBlobs(server.db, blobs, later)).blobsRemoved).toBeGreaterThanOrEqual(1);
    expect(await (await call(`/api/files/${file.id}/content`, owner)).text()).toBe("neuer");
  });
});

const share = (id: string, email: string, role: "view" | "edit") =>
  call(`/api/nodes/${id}/shares`, owner, json("PUT", { email, role }));

const authors = async (id: string, cookie: string) =>
  versionSchema
    .array()
    .parse(await (await call(`/api/files/${id}/versions`, cookie)).json())
    .map((version) => [version.number, version.author ?? null]);

describe("who saved a version", () => {
  it("records the account whose save made it, and shows its name to whoever may see the file", async () => {
    const file = await upload("Gemeinsam.txt", "von Vera");
    await share(file.id, "emil@example.org", "edit");
    await share(file.id, "gast@example.org", "view");
    const saved = await call(`/api/files/${file.id}/content`, editor, { method: "PUT", body: "von Emil" });
    expect(saved.status).toBe(200);

    const expected = [
      [2, { name: "Emil", token: false }],
      [1, { name: "Vera", token: false }],
    ];
    expect(await authors(file.id, owner)).toEqual(expected);
    expect(await authors(file.id, guest)).toEqual(expected);
  });

  it("says that a save came with a personal access token, as from an MCP client", async () => {
    const file = await upload("Per Token.txt", "eins");
    const token = await tokenFor(server, owner, "write");
    const saved = await server.app.request(`/api/files/${file.id}/content`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}` },
      body: "zwei",
    });
    expect(saved.status).toBe(200);
    expect((await authors(file.id, owner))[0]).toEqual([2, { name: "Vera", token: true }]);
  });

  it("records who restored an older version", async () => {
    const file = await upload("Zurück.txt", "eins");
    await share(file.id, "emil@example.org", "edit");
    await save(file.id, "zwei");
    const restored = await call(`/api/files/${file.id}/versions/1/restore`, editor, { method: "POST" });
    expect(restored.status).toBe(200);
    expect((await authors(file.id, owner))[0]).toEqual([3, { name: "Emil", token: false }]);
  });

  it("leaves out the name of someone who no longer has the file", async () => {
    const file = await upload("Ehemals.txt", "eins");
    await share(file.id, "emil@example.org", "edit");
    await share(file.id, "gast@example.org", "view");
    await call(`/api/files/${file.id}/content`, editor, { method: "PUT", body: "zwei" });
    const shares = (await (await call(`/api/nodes/${file.id}/shares`, owner)).json()) as Share[];
    const emil = shares.find((entry) => entry.name === "Emil");
    await call(`/api/nodes/${file.id}/shares/${emil?.userId}`, owner, { method: "DELETE" });

    expect((await authors(file.id, owner))[0]).toEqual([2, { token: false }]);
    expect((await authors(file.id, guest))[0]).toEqual([2, { token: false }]);
  });

  it("serves an older version to whoever may only look", async () => {
    const file = await upload("Ansehen.txt", "alt");
    await share(file.id, "gast@example.org", "view");
    await save(file.id, "neu");
    const old = await call(`/api/files/${file.id}/content?version=1`, guest);
    expect(old.status).toBe(200);
    expect(await old.text()).toBe("alt");
    expect((await call(`/api/files/${file.id}/content?version=1`, editor)).status).toBe(404);
  });
});

describe("migration 0008", () => {
  it("keeps versions saved before it, without an author", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
    try {
      const folder = join(dir, "drizzle");
      await cp(join(import.meta.dirname, "../drizzle"), folder, { recursive: true });
      const journalPath = join(folder, "meta/_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8"));
      const before = {
        ...journal,
        entries: journal.entries.filter((entry: { idx: number }) => entry.idx < 8),
      };
      await writeFile(journalPath, JSON.stringify(before));
      const connection = connect(join(dir, "alt.db"));
      const { db } = connection;
      migrate(db, { migrationsFolder: folder });
      db.run(sql`insert into user (id, name, email, email_verified, created_at, updated_at)
                 values ('u1', 'Alt', 'alt@example.org', 0, 0, 0)`);
      db.run(sql`insert into nodes (id, kind, owner_id, parent_id, name, name_key, mime, size, version, created_at, updated_at)
                 values ('n1', 'file', 'u1', null, 'Alt.txt', 'alt.txt', 'text/plain', 1, 1, 0, 0)`);
      db.run(sql`insert into versions (id, file_id, number, size, sha256, created_at)
                 values ('v1', 'n1', 1, 1, ${"a".repeat(64)}, 0)`);
      migrateDatabase(db);
      const listed = listVersions(db, "u1", "n1");
      expect(listed.ok && listed.value.map(({ number, author }) => ({ number, author }))).toEqual([
        { number: 1, author: undefined },
      ]);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("who saved a version, on every way in", () => {
  const asToken = (token: string, path: string, init: RequestInit = {}) =>
    server.app.request(path, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });

  it("records an upload, a new blank file and a copy made with a personal access token", async () => {
    const token = await tokenFor(server, owner, "write");
    const form = new FormData();
    form.append("file", new File(["per Skript"], "Skript.txt", { type: "text/plain" }));
    const uploaded = nodeSchema.parse(
      await (await asToken(token, "/api/files", { method: "POST", body: form })).json(),
    );
    const blank = nodeSchema.parse(
      await (
        await asToken(
          token,
          "/api/files/blank",
          json("POST", { parentId: null, name: "Leer", format: "docx" }),
        )
      ).json(),
    );
    const copy = nodeSchema.parse(
      await (await asToken(token, `/api/files/${uploaded.id}/copy`, { method: "POST" })).json(),
    );

    const byToken = [[1, { name: "Vera", token: true }]];
    expect(await authors(uploaded.id, owner)).toEqual(byToken);
    expect(await authors(blank.id, owner)).toEqual(byToken);
    expect(await authors(copy.id, owner)).toEqual(byToken);
  });

  it("keeps the versions of a deleted account, without an author", async () => {
    const lotte = await server.signUp("Lotte");
    const file = await upload("Abschied.txt", "von Vera");
    await share(file.id, "lotte@example.org", "edit");
    expect(
      (await call(`/api/files/${file.id}/content`, lotte, { method: "PUT", body: "von Lotte" })).status,
    ).toBe(200);
    // Wie ein Löschen des Kontos in der Datenbank: die Fremdschlüssel entscheiden (Migration 0008).
    server.db.run(sql`delete from user where email = 'lotte@example.org'`);

    expect(await authors(file.id, owner)).toEqual([
      [2, null],
      [1, { name: "Vera", token: false }],
    ]);
  });
});
