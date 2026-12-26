import { utimes } from "node:fs/promises";
import { join } from "node:path";
import { nodeSchema } from "@schreibzeug/files-api";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BLOB_GRACE_MS, collectBlobs } from "../src/blob-collection";
import { createBlobStore, sha256Of } from "../src/blobs";
import { startServer, type TestServer } from "./harness";

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server?.stop());

const encode = (content: string) => new TextEncoder().encode(content);

/** Legt Dateien an, löscht sie endgültig und datiert ihre Blobs über die Schonfrist zurück. */
const deletedLongAgo = async (cookie: string, contents: string[]) => {
  const call = (path: string, init: RequestInit = {}) =>
    server.app.request(path, { ...init, headers: { cookie, ...init.headers } });
  const upload = async (content: string) => {
    const body = new FormData();
    body.set("file", new File([content], `${content}.txt`));
    return nodeSchema.parse(await (await call("/api/files", { method: "POST", body })).json());
  };
  const dir = join(server.dataDir, "blobs");
  const old = new Date(Date.now() - BLOB_GRACE_MS - 1000);
  for (const content of contents) {
    const { id } = await upload(content);
    await call(`/api/nodes/${id}/trash`, { method: "POST" });
    await call(`/api/nodes/${id}`, { method: "DELETE" });
    const sha256 = sha256Of(encode(content));
    await utimes(join(dir, sha256.slice(0, 2), sha256), old, old);
  }
  return { call, upload, blobs: createBlobStore(dir) };
};

it("keeps the bytes of a deleted file that is uploaded again while the collection runs", async () => {
  const contents = ["eins", "zwei"];
  const { call, upload, blobs } = await deletedLongAgo(await server.signUp("Wieder"), contents);

  // Beim ersten Entfernen kommen beide wieder: Die Sammlung hat sie da schon für unbenutzt befunden.
  const again: string[] = [];
  const meanwhile: typeof blobs = {
    ...blobs,
    remove: async (...args) => {
      if (again.length === 0) for (const content of contents) again.push((await upload(content)).id);
      return blobs.remove(...args);
    },
  };
  const { blobsRemoved } = await collectBlobs(server.db, meanwhile, new Date());

  expect(again).toHaveLength(2);
  const read = await Promise.all(again.map(async (id) => (await call(`/api/files/${id}/content`)).text()));
  expect(read).toEqual(contents);
  expect(blobsRemoved).toBe(0);
});

it("still removes the unused blobs that are not stored again", async () => {
  const { blobs } = await deletedLongAgo(await server.signUp("Fort"), ["drei", "vier"]);

  const { blobsRemoved } = await collectBlobs(server.db, blobs, new Date());

  expect(blobsRemoved).toBeGreaterThanOrEqual(2);
  const left = (await blobs.list()).map(({ sha256 }) => sha256);
  expect(left).not.toContain(sha256Of(encode("drei")));
  expect(left).not.toContain(sha256Of(encode("vier")));
});
