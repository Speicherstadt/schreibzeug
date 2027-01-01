import * as fs from "node:fs/promises";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth/auth";
import { createBlobStore } from "../src/blobs";
import { type Connection, connect, migrateDatabase } from "../src/db/database";
import { makeServerSignature } from "./harness";

vi.mock("node:fs/promises", { spy: true });

const serverSignature = await makeServerSignature();

describe("GET /api/health", () => {
  let dataDir: string;
  let connection: Connection;
  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "schreibzeug-health-"));
    connection = connect(join(dataDir, "schreibzeug.db"));
    migrateDatabase(connection.db);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    connection?.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const appFor = (healthDataDir: string) => {
    const { db } = connection;
    const deps = {
      db,
      dataDir: healthDataDir,
      serverSignature,
      logSigningIp: false,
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

  it.each(["writeFile", "sync"] as const)(
    "reports dataDir if %s fails after opening the probe file",
    async (operation) => {
      const { open } = await vi.importActual<typeof fs>("node:fs/promises");
      vi.mocked(fs.open).mockImplementationOnce(async (path, flags, mode) => {
        const file = await open(path, flags, mode);
        vi.spyOn(file, operation).mockRejectedValueOnce(
          Object.assign(new Error("No space left on device"), { code: "ENOSPC" }),
        );
        return file;
      });

      const entries = (await readdir(dataDir)).sort();
      const reply = await appFor(dataDir).request("/api/health");

      expect(reply.status).toBe(503);
      expect(await reply.json()).toEqual({ ok: false, failed: ["dataDir"] });
      expect((await readdir(dataDir)).sort()).toEqual(entries);
    },
  );

  it("reports both components together when the database and data directory are unavailable", async () => {
    const blocked = join(dataDir, "not-a-directory");
    await writeFile(blocked, "");
    const app = appFor(blocked);
    connection.close();

    const reply = await app.request("/api/health");

    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ ok: false, failed: ["database", "dataDir"] });
  });
});
