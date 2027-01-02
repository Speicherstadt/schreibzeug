import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionSaveHeaders } from "@schreibzeug/files-api";
import { createBlobStore } from "@schreibzeug/server/blobs";
import { ok } from "@schreibzeug/server/result";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalApp, localHub } from "../src/app";
import { createFolder } from "../src/folder";
import { COOKIE, tokenGate } from "../src/gate";
import { createIds } from "../src/ids";

/** A copy whose session is over: what it replaced would be gone, the desktop app keeps no older versions. */

const TOKEN = "a-token-for-the-tests-only";
const headers = { cookie: `${COOKIE}=${TOKEN}`, origin: "http://localhost" };
let base = "";
afterEach(() => rm(base, { recursive: true, force: true }));

const start = async () => {
  base = await mkdtemp(join(tmpdir(), "schreibzeug-local-late-copy-"));
  const root = join(base, "Dokumente");
  await Promise.all([mkdir(root), mkdir(join(base, "media"))]);
  const trashed = join(base, "trashed.docx");
  const trash = (path: string) => rename(path, trashed).then(() => ok(null));
  const folder = createFolder({ root, ids: createIds(), trash });
  const timers: Array<() => void> = [];
  const setTimer = (run: () => void) => {
    timers.push(run);
    return () => {};
  };
  const hub = localHub(folder, { setTimer });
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
    const created = await folder.createFile(null, "Bericht.docx", new TextEncoder().encode("neu"));
    if (!created.ok) throw new Error("no file");
    return created.value.id;
  };
  const id = await create();
  const put = async (text: string, more: Record<string, string> = {}) => {
    const reply = await app.request(`/api/files/${id}/content`, {
      method: "PUT",
      headers: { ...headers, ...more },
      body: text,
    });
    const { version, error } = (await reply.json()) as { version?: number; error?: { code: string } };
    return version ?? error?.code;
  };
  const remove = () => app.request(`/api/nodes/${id}/trash`, { method: "POST", headers });
  /** A window with one change the relay has. */
  const open = async () => {
    const messages: Array<Record<string, unknown>> = [];
    const member = (await hub.open(id, { id: "local", name: "T" }, (m) => messages.push(m))) as string;
    const { key, baseVersion } = messages[0] as { key: string; baseVersion: number };
    hub.message(member, { type: "auth", user: { id: "local" } });
    hub.message(member, {
      type: "saveChanges",
      changes: '["a"]',
      startSaveChanges: true,
      endSaveChanges: true,
    });
    const save = { baseVersion, index: 1, key, cuts: 0, member };
    return {
      store: (text: string) => put(text, sessionSaveHeaders(save)),
      sign: (text: string) => put(text, sessionSaveHeaders({ ...save, replaces: true })),
      close: () => hub.close(member),
      messages,
    };
  };
  const path = join(root, "Bericht.docx");
  const hourPasses = () => {
    for (const run of timers.splice(0)) run();
  };
  return {
    id,
    create,
    put,
    remove,
    open,
    folder,
    hub,
    hourPasses,
    path,
    trashed,
    onDisk: () => readFile(path, "utf8"),
  };
};

describe("a late copy of the window that stored the newest version", () => {
  const stored = async () => {
    const started = await start();
    const late = await started.open();
    expect(await late.store("a")).toBe(2);
    late.close();
    expect(started.hub.session(started.id)).toBeUndefined();
    return { ...started, late };
  };

  it("does not overwrite what another program has written since, saved or signed", async () => {
    const { late, path, onDisk } = await stored();
    await writeFile(path, "anderes Programm");
    expect(await late.store("a und mehr")).toBe("session_gone");
    expect(await late.sign("a, signiert")).toBe("changed_since");
    expect(await onDisk()).toBe("anderes Programm");
  });

  it("does not overwrite a new file of the same name, saved or signed", async () => {
    const { id, create, late, folder, onDisk } = await stored();
    expect((await folder.trash(id)).ok).toBe(true);
    expect(await create()).not.toBe(id);
    expect(await late.store("a und mehr")).toBe("session_gone");
    expect(await late.sign("a, signiert")).toBe("changed_since");
    expect(await onDisk()).toBe("neu");
  });
});

it("a file put back from the trash keeps its unsaved changes for the next window", async () => {
  const { id, open, folder, hub, path, trashed } = await start();
  const window = await open();
  window.close();
  expect((await folder.trash(id)).ok).toBe(true);
  await rename(trashed, path);
  await open();
  // Its own change and the one of the window before, which no version holds.
  expect(hub.session(id)?.changes).toHaveLength(2);
});

describe("a late copy of a session that ran out unsaved", () => {
  const ranOut = async () => {
    const started = await start();
    const [signer, late] = [await started.open(), await started.open()];
    signer.close();
    late.close();
    started.hourPasses();
    expect(started.hub.session(started.id)).toBeUndefined();
    return { ...started, signer, late };
  };

  it("is taken while it may be the only one of its changes", async () => {
    const { late, onDisk } = await ranOut();
    expect(await late.store("a")).toBe(2);
    expect(await onDisk()).toBe("a");
  });

  it("does not replace a version signed from another copy", async () => {
    const { signer, late, onDisk } = await ranOut();
    expect(await signer.sign("a, signiert")).toBe(2);
    expect(await late.store("a")).toBe("session_gone");
    expect(await onDisk()).toBe("a, signiert");
  });

  it("does not replace what the next session has saved", async () => {
    const { open, late, onDisk } = await ranOut();
    const next = await open();
    expect(await next.store("b")).toBe(2);
    expect(await late.store("a")).toBe("session_gone");
    expect(await onDisk()).toBe("b");
  });

  it("does not replace what came over the API", async () => {
    const { put, late, onDisk } = await ranOut();
    expect(await put("API")).toBe(2);
    expect(await late.store("a")).toBe("session_gone");
    expect(await onDisk()).toBe("API");
  });
});

it("a save counts the version up only when it answers: the relay knows no new number before that", async () => {
  base = await mkdtemp(join(tmpdir(), "schreibzeug-local-late-copy-"));
  const state = { answered: false };
  const seen = Promise.withResolvers<boolean>();
  const versions = new (class extends Map<string, number> {
    override set(id: string, version: number) {
      // Without waiting for the disk, the answer is there before anything else has its turn.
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

it("a window learns at once that its file was deleted", async () => {
  const { open, remove } = await start();
  const window = await open();
  expect((await remove()).ok).toBe(true);
  expect(window.messages.at(-1)).toMatchObject({ type: "drop" });
});

it("a file in a folder first listed while that is being deleted does not pass its id on to a new one", async () => {
  await start();
  const root = join(base, "Dokumente");
  const seen: string[] = [];
  const folder = createFolder({
    root,
    ids: createIds(),
    trash: async (path) => {
      const [post] = await children(null);
      for (const { id } of await children(post?.id ?? null)) seen.push(id);
      await rename(path, join(base, "Post"));
      return ok(null);
    },
  });
  const children = async (id: string | null) => {
    const listed = await folder.listing(id);
    return listed.ok ? listed.value.children.filter(({ name }) => name !== "Bericht.docx") : [];
  };
  const fill = async (text: string) => {
    await mkdir(join(root, "Post"));
    await writeFile(join(root, "Post", "Brief.docx"), text);
    return (await children(null))[0]?.id ?? "";
  };
  await folder.trash(await fill("alt"));
  const [letter] = await children(await fill("neu"));
  expect(seen).toHaveLength(1);
  expect(letter?.id).not.toBe(seen[0]);
});
