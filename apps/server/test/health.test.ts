import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth/auth";
import { createBlobStore } from "../src/blobs";
import { type Connection, connect, migrateDatabase } from "../src/db/database";

describe("GET /api/health", () => {
  let dataDir: string;
  let connection: Connection;
  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "schreibzeug-health-"));
    connection = connect(join(dataDir, "schreibzeug.db"));
    migrateDatabase(connection.db);
  });
  afterEach(async () => {
    connection?.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const appFor = (healthDataDir: string) => {
    const { db } = connection;
    const deps = {
      db,
      dataDir: healthDataDir,
      auth: createAuth({ db, secret: "health-test-secret-that-is-long-enough", openSignup: false }),
      blobs: createBlobStore(join(dataDir, "blobs")),
      maxUploadBytes: 1024,
      disk: async () => null,
    };
    return createApp(deps);
  };

  it("reports a healthy server without a session and leaves the data directory intact", async () => {
    const app = appFor(dataDir);
    const entries = (await readdir(dataDir)).sort();
    const replies = await Promise.all([app.request("/api/health"), app.request("/api/health")]);

    for (const reply of replies) {
      expect(reply.status).toBe(200);
      expect(await reply.json()).toEqual({ ok: true });
    }
    expect((await readdir(dataDir)).sort()).toEqual(entries);
  });

  it("reports only the database when the connection is closed", async () => {
    const app = appFor(dataDir);
    connection.close();

    const reply = await app.request("/api/health");
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ ok: false, failed: ["database"] });
  });

  it("reports only the data directory when the server cannot write in it", async () => {
    // Ein Dateipfad ist auch für privilegierte Testprozesse kein beschreibbares Verzeichnis.
    const blocked = join(dataDir, "not-a-directory");
    await writeFile(blocked, "");
    const app = appFor(blocked);

    const reply = await app.request("/api/health");
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ ok: false, failed: ["dataDir"] });
  });
});
