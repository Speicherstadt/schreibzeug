import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SESSION_SAVE_HEADER, sessionSaveHeaders } from "@schreibzeug/files-api";
import { createBlobStore } from "@schreibzeug/server/blobs";
import { createHub } from "@schreibzeug/server/collab/hub";
import { ok } from "@schreibzeug/server/result";
import type { UpgradeWebSocket } from "hono/ws";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalApp } from "../src/app";
import { createFolder } from "../src/folder";
import { COOKIE, tokenGate } from "../src/gate";
import { createIds } from "../src/ids";

const TOKEN = "a-token-for-the-tests-only";
let base = "";
afterEach(() => rm(base, { recursive: true, force: true }));

const start = async () => {
  base = await mkdtemp(join(tmpdir(), "schreibzeug-local-outside-edit-"));
  const root = join(base, "Dokumente");
  await Promise.all([mkdir(root), mkdir(join(base, "media"))]);
  const folder = createFolder({ root, ids: createIds(), trash: async () => ok(null) });
  const hub = createHub({
    access: async (fileId) => {
      const file = await folder.findFile(fileId);
      return file.ok && file.value.version !== null ? { version: file.value.version, role: "owner" } : null;
    },
  });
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
  return { app, hub, root, headers: { cookie: `${COOKIE}=${TOKEN}`, origin: "http://localhost" } };
};

describe("the kept base of an earlier session", () => {
  it("is not served for a later session at the same version number after an outside edit", async () => {
    const { app, hub, root, headers } = await start();
    const created = await app.request("/api/files/blank", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ parentId: null, name: "Bericht", format: "docx" }),
    });
    const { id } = (await created.json()) as { id: string };
    await writeFile(join(root, "Bericht.docx"), new Uint8Array([0xa]));
    const content = async (version?: number) => {
      const r = await app.request(`/api/files/${id}/content${version ? `?version=${version}` : ""}`, {
        headers,
      });
      return { status: r.status, bytes: [...new Uint8Array(await r.arrayBuffer())] };
    };

    // 1. A window opens the file (session at version 1, loads A) and closes without a change.
    const a = (await hub.open(id, { id: "local", name: "T" }, () => {})) as string;
    hub.message(a, { type: "auth", user: { id: "local" } });
    expect((await content(1)).bytes).toEqual([0xa]);
    hub.close(a);
    expect(hub.session(id)).toBeUndefined();

    // 2. The file is edited in another program: B on disk. Outside writes keep the version number.
    await writeFile(join(root, "Bericht.docx"), new Uint8Array([0xb]));

    // 3. A window opens it again: a new session, again at version 1; it loads B.
    const b = (await hub.open(id, { id: "local", name: "T" }, () => {})) as string;
    hub.message(b, { type: "auth", user: { id: "local" } });
    expect(hub.session(id)?.baseVersion).toBe(1);
    expect((await content(1)).bytes).toEqual([0xb]);

    // 4. That window saves without a change (Ctrl+S): version 2, still B.
    const put = await app.request(`/api/files/${id}/content`, {
      method: "PUT",
      headers: { ...headers, [SESSION_SAVE_HEADER]: "1:0" },
      body: new Uint8Array([0xb]),
    });
    expect(put.status).toBe(200);

    // 5. A second window joins the session (version 1) and loads it: it must get B, as the first did.
    const c = (await hub.open(id, { id: "local", name: "T" }, () => {})) as string;
    hub.message(c, { type: "auth", user: { id: "local" } });
    expect(hub.session(id)?.baseVersion).toBe(1);
    expect((await content(1)).bytes).toEqual([0xb]);
  });
});

describe("a version made from the document in one of two windows, such as a signed one (#743)", () => {
  it("ends their session: the other window's next save does not replace it, and it opens the new version", async () => {
    const { app, hub, headers } = await start();
    const created = await app.request("/api/files/blank", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ parentId: null, name: "Bericht", format: "docx" }),
    });
    const { id } = (await created.json()) as { id: string };
    const messages: Array<Record<string, unknown>> = [];
    const other = (await hub.open(id, { id: "local", name: "T" }, (m) => messages.push(m))) as string;
    hub.message(other, { type: "auth", user: { id: "local" } });
    const change = { type: "saveChanges", changes: '["b1"]', startSaveChanges: true, endSaveChanges: true };
    hub.message(other, change);
    const put = async (byte: number, index: number, replaces: boolean) => {
      const save = { baseVersion: 1, index, key: String(messages[0]?.key), cuts: 0, replaces };
      const reply = await app.request(`/api/files/${id}/content`, {
        method: "PUT",
        headers: { ...headers, ...sessionSaveHeaders(save) },
        body: new Uint8Array([byte]),
      });
      const { version, error } = (await reply.json()) as { version?: number; error?: { code: string } };
      return version ?? error?.code;
    };
    expect(await put(1, 0, true)).toBe("changed_since");
    expect(await put(2, 1, true)).toBe(2);
    expect(messages.at(-1)).toMatchObject({ type: "schreibzeug:session", baseVersion: 2 });
    expect(await put(3, 1, false)).toBe("session_gone");
    const content = await app.request(`/api/files/${id}/content?version=2`, { headers });
    expect([...new Uint8Array(await content.arrayBuffer())]).toEqual([2]);
  });

  it("is not replaced by another one made from an old copy, also once every window is closed", async () => {
    const { app, hub, headers } = await start();
    const created = await app.request("/api/files/blank", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ parentId: null, name: "Bericht", format: "docx" }),
    });
    const { id } = (await created.json()) as { id: string };
    const open = async () => {
      const messages: Array<Record<string, unknown>> = [];
      const member = (await hub.open(id, { id: "local", name: "T" }, (m) => messages.push(m))) as string;
      hub.message(member, { type: "auth", user: { id: "local" } });
      const { key, baseVersion } = messages[0] as { key: string; baseVersion: number };
      const sign = async (byte: number) => {
        const save = { baseVersion, index: 0, key, cuts: 0, member, replaces: true };
        const reply = await app.request(`/api/files/${id}/content`, {
          method: "PUT",
          headers: { ...headers, ...sessionSaveHeaders(save) },
          body: new Uint8Array([byte]),
        });
        const { version, error } = (await reply.json()) as { version?: number; error?: { code: string } };
        return version ?? error?.code;
      };
      const letOthersIn = () => hub.message(member, { type: "unLockDocument", isSave: false, unlock: true });
      return { sign, letOthersIn, close: () => hub.close(member) };
    };
    const old = await open();
    const other = await open();
    old.letOthersIn();
    expect(await other.sign(2)).toBe(2);
    other.close();
    old.close();
    expect(hub.session(id)).toBeUndefined();
    // Was im alten Fenster noch in einem Feld steht, zählt das Protokoll nicht: Die Kopie nennt 0 Änderungen.
    expect(await old.sign(3)).toBe("changed_since");
    const content = await app.request(`/api/files/${id}/content`, { headers });
    expect([...new Uint8Array(await content.arrayBuffer())]).toEqual([2]);
  });
});
