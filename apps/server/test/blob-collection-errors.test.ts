import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BLOB_GRACE_MS, collectBlobs } from "../src/blob-collection";
import { type BlobStore, createBlobStore } from "../src/blobs";
import { type Connection, connect, migrateDatabase } from "../src/db/database";

const HOUR = 60 * 60 * 1000;
const encode = (text: string) => new TextEncoder().encode(text);

describe("blob collection with failures and leftovers", () => {
  let connection: Connection;
  let dir: string;
  let blobs: BlobStore;

  beforeAll(() => {
    connection = connect(":memory:");
    migrateDatabase(connection.db);
  });
  afterAll(async () => {
    connection.close();
    await rm(dir, { recursive: true, force: true });
  });

  // A store of its own per test: what an earlier test left must not count in the next.
  const freshStore = async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = await mkdtemp(join(tmpdir(), "schreibzeug-blobs-"));
    blobs = createBlobStore(dir);
  };

  const later = () => new Date(Date.now() + BLOB_GRACE_MS + 60_000);
  const temporaryNames = async () => (await readdir(dir)).filter((name) => name.startsWith(".tmp-"));
  const leftover = async (name: string, ageMs: number) => {
    await writeFile(join(dir, name), "half a blob");
    const time = new Date(Date.now() - ageMs);
    await utimes(join(dir, name), time, time);
  };

  it("goes on after a blob that cannot be removed, and reports it", async () => {
    await freshStore();
    const keys = await Promise.all(["eins", "zwei", "drei"].map((text) => blobs.put(encode(text))));
    const [broken] = keys;
    const refused = Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    const failing: BlobStore = {
      ...blobs,
      remove: (sha256, storedAt) =>
        sha256 === broken ? Promise.reject(refused) : blobs.remove(sha256, storedAt),
    };

    const result = await collectBlobs(connection.db, failing, later());

    expect(result.blobsRemoved).toBe(2);
    expect(result.failed.map(({ name }) => name)).toEqual([broken]);
    expect(String(result.failed[0]?.error)).toContain("EPERM");
    expect((await blobs.list()).map(({ sha256 }) => sha256)).toEqual([broken]);
  });

  it("removes a temporary file older than the grace and keeps a younger one", async () => {
    await freshStore();
    const old = ".tmp-11111111-1111-4111-8111-111111111111";
    const young = ".tmp-22222222-2222-4222-8222-222222222222";
    await leftover(old, BLOB_GRACE_MS + 60_000);
    await leftover(young, 60_000);

    const result = await collectBlobs(connection.db, blobs, new Date());

    expect(result.temporariesRemoved).toBe(1);
    expect(await temporaryNames()).toEqual([young]);
  });

  it("touches nothing in the root folder that `put` did not name", async () => {
    await freshStore();
    await leftover("notiz.txt", 2 * BLOB_GRACE_MS);
    await blobs.put(encode("bleibt"));

    await collectBlobs(connection.db, blobs, new Date());

    expect(await readdir(dir)).toContain("notiz.txt");
    await expect(blobs.removeTemporary("../notiz.txt")).rejects.toThrow("not a temporary file");
  });

  it("reports a temporary file that cannot be removed and still removes the blobs", async () => {
    await freshStore();
    const key = await blobs.put(encode("unbenutzt"));
    await leftover(".tmp-33333333-3333-4333-8333-333333333333", 2 * HOUR);
    const failing: BlobStore = { ...blobs, removeTemporary: () => Promise.reject(new Error("EACCES")) };

    const result = await collectBlobs(connection.db, failing, later());

    expect(result.blobsRemoved).toBe(1);
    expect(result.failed).toHaveLength(1);
    expect((await blobs.list()).map(({ sha256 }) => sha256)).not.toContain(key);
  });
});
