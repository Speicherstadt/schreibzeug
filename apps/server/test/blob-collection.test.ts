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

it("keeps the bytes of a deleted file that is uploaded again while the collection runs", async () => {
  const cookie = await server.signUp("Wieder");
  const call = (path: string, init: RequestInit = {}) =>
    server.app.request(path, { ...init, headers: { cookie } });
  const upload = async (content: string) => {
    const body = new FormData();
    body.set("file", new File([content], `${content}.txt`));
    return nodeSchema.parse(await (await call("/api/files", { method: "POST", body })).json());
  };
  const dir = join(server.dataDir, "blobs");
  const blobs = createBlobStore(dir);
  const contents = ["eins", "zwei"];
  const old = new Date(Date.now() - BLOB_GRACE_MS - 1000);
  for (const content of contents) {
    const { id } = await upload(content);
    await call(`/api/nodes/${id}/trash`, { method: "POST" });
    await call(`/api/nodes/${id}`, { method: "DELETE" });
    const sha256 = sha256Of(new TextEncoder().encode(content));
    await utimes(join(dir, sha256.slice(0, 2), sha256), old, old);
  }

  // Beim ersten Entfernen kommen beide wieder: Die Sammlung hat sie da schon für unbenutzt befunden.
  const again: string[] = [];
  const meanwhile: typeof blobs = {
    ...blobs,
    remove: async (...args) => {
      if (again.length === 0) for (const content of contents) again.push((await upload(content)).id);
      await blobs.remove(...args);
    },
  };
  await collectBlobs(server.db, meanwhile, new Date());

  expect(again).toHaveLength(2);
  const read = await Promise.all(again.map(async (id) => (await call(`/api/files/${id}/content`)).text()));
  expect(read).toEqual(contents);
});
