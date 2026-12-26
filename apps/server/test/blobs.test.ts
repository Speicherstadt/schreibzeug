import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BlobStore, createBlobStore } from "../src/blobs";

const HOUR = 60 * 60 * 1000;
const bytes = new TextEncoder().encode("Inhalt");

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "schreibzeug-blobs-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** Speichert die Bytes und datiert sie zurück; liefert den Eintrag, wie ihn die Liste der Sammlung zeigt. */
const storedLongAgo = async (blobs: BlobStore) => {
  const sha256 = await blobs.put(bytes);
  const old = new Date(Date.now() - 2 * HOUR);
  const path = join(dir, sha256.slice(0, 2), sha256);
  await utimes(path, old, old);
  const [listed] = await blobs.list();
  if (!listed) throw new Error("not listed");
  return listed;
};

describe("removing a blob", () => {
  it("removes a blob that was not stored again since it was listed", async () => {
    const blobs = createBlobStore(dir);
    const { sha256, storedAt } = await storedLongAgo(blobs);

    expect(await blobs.remove(sha256, storedAt)).toBe(true);

    expect(await blobs.list()).toEqual([]);
  });

  it("keeps a blob that was stored again after it was listed", async () => {
    const blobs = createBlobStore(dir);
    const { sha256, storedAt } = await storedLongAgo(blobs);
    // Der Upload läuft über eine andere Instanz als die Sammlung: die Sperre gilt je Blob, nicht je Store.
    await createBlobStore(dir).put(bytes);

    expect(await blobs.remove(sha256, storedAt)).toBe(false);

    expect(await blobs.get(sha256)).toEqual(bytes);
  });

  it("leaves a readable blob whichever of storing again and removing is first", async () => {
    const blobs = createBlobStore(dir);
    const { sha256, storedAt } = await storedLongAgo(blobs);

    await Promise.all([blobs.remove(sha256, storedAt), blobs.put(bytes)]);
    expect(await blobs.get(sha256)).toEqual(bytes);

    const second = await storedLongAgo(blobs);
    await Promise.all([blobs.put(bytes), blobs.remove(second.sha256, second.storedAt)]);
    expect(await blobs.get(sha256)).toEqual(bytes);
  });

  it("writes a blob again that was removed just before it is stored", async () => {
    const blobs = createBlobStore(dir);
    const { sha256, storedAt } = await storedLongAgo(blobs);
    await blobs.remove(sha256, storedAt);

    expect(await blobs.put(bytes)).toBe(sha256);

    expect(await blobs.get(sha256)).toEqual(bytes);
  });
});
