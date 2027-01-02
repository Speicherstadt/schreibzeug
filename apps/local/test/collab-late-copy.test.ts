import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionSaveHeaders } from "@schreibzeug/files-api";
import { createBlobStore } from "@schreibzeug/server/blobs";
import { createHub } from "@schreibzeug/server/collab/hub";
import { ok } from "@schreibzeug/server/result";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalApp, ownerAccess } from "../src/app";
import { createFolder } from "../src/folder";
import { COOKIE, tokenGate } from "../src/gate";
import { createIds } from "../src/ids";

const TOKEN = "a-token-for-the-tests-only";
const headers = { cookie: `${COOKIE}=${TOKEN}`, origin: "http://localhost" };
let base = "";
afterEach(() => rm(base, { recursive: true, force: true }));

/** Version 2 comes from a window whose connection then breaks: the session is over, its copy is not. */
const lateCopy = async () => {
  base = await mkdtemp(join(tmpdir(), "schreibzeug-local-late-copy-"));
  const root = join(base, "Dokumente");
  await Promise.all([mkdir(root), mkdir(join(base, "media"))]);
  const trash = (path: string) => rm(path).then(() => ok(null));
  const folder = createFolder({ root, ids: createIds(), trash });
  const hub = createHub({ access: ownerAccess(folder) });
  const upgradeWebSocket = (() => () => new Response(null, { status: 426 })) as unknown as UpgradeWebSocket;
  const app = createLocalApp({
    folder,
    rootName: "Dokumente",
    user: { id: "local", name: "T" },
    gate: tokenGate(TOKEN),
    media: createBlobStore(join(base, "media")),
    maxUploadBytes: 64 * 1024,
    disk: async () => null,
    log: () => {},
    collab: { hub, upgradeWebSocket },
  });
  const create = async () => {
    const created = await folder.createFile(null, "Bericht.docx", new Uint8Array([1]));
    if (!created.ok) throw new Error("no file");
    return created.value.id;
  };
  const id = await create();
  const messages: Array<Record<string, unknown>> = [];
  const member = (await hub.open(id, { id: "local", name: "T" }, (m) => messages.push(m))) as string;
  const key = String(messages[0]?.key);
  hub.message(member, { type: "auth", user: { id: "local" } });
  hub.message(member, {
    type: "saveChanges",
    changes: '["a"]',
    startSaveChanges: true,
    endSaveChanges: true,
  });
  const store = async (byte: number, replaces = false) => {
    const save = { baseVersion: 1, index: 1, key, cuts: 0, member, replaces };
    const reply = await app.request(`/api/files/${id}/content`, {
      method: "PUT",
      headers: { ...headers, ...sessionSaveHeaders(save) },
      body: new Uint8Array([byte]),
    });
    const { version, error } = (await reply.json()) as { version?: number; error?: { code: string } };
    return version ?? error?.code;
  };
  expect(await store(2)).toBe(2);
  hub.close(member);
  expect(hub.session(id)).toBeUndefined();
  const path = join(root, "Bericht.docx");
  return { id, create, store, folder, path, onDisk: async () => [...(await readFile(path))] };
};

describe("a late copy of the window that stored the newest version", () => {
  it("does not overwrite what another program has written since", async () => {
    const { store, path, onDisk } = await lateCopy();
    await writeFile(path, new Uint8Array([9]));
    expect(await store(3)).toBe("session_gone");
    expect(await onDisk()).toEqual([9]);
  });

  it("does not overwrite a new file of the same name when it is signed", async () => {
    const { id, create, store, folder, onDisk } = await lateCopy();
    expect((await folder.trash(id)).ok).toBe(true);
    expect(await create()).toBe(id);
    expect(await store(3, true)).toBe("changed_since");
    expect(await onDisk()).toEqual([1]);
  });
});

it("a save counts the version up only when it answers: the relay knows no new number before that", async () => {
  base = await mkdtemp(join(tmpdir(), "schreibzeug-local-late-copy-"));
  const state = { answered: false };
  const seen = Promise.withResolvers<boolean>();
  const versions = new (class extends Map<string, number> {
    override set(id: string, version: number) {
      // Ohne Warten auf die Platte ist die Antwort da, bevor irgendetwas anderes drankommt.
      const look = (rounds: number): void =>
        rounds === 0 ? seen.resolve(state.answered) : queueMicrotask(() => look(rounds - 1));
      look(50);
      return super.set(id, version);
    }
  })();
  const folder = createFolder({ root: base, ids: createIds(), trash: async () => ok(null), versions });
  const created = await folder.createFile(null, "Bericht.docx", new Uint8Array([1]));
  if (!created.ok) throw new Error("no file");
  const written = await folder.write(created.value.id, new Uint8Array([2]));
  state.answered = true;
  expect(written).toMatchObject({ ok: true, value: { version: 2 } });
  expect(await seen.promise).toBe(true);
});
