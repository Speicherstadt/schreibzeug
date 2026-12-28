/** Endgültiges Löschen: wer darf, was geht und was bleibt, sehr tiefe Ordner, die Frist. */

import { mediaSchema, nodeSchema, storageSchema } from "@schreibzeug/files-api";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createToken } from "../src/auth/tokens";
import { BLOB_GRACE_MS, collectBlobs } from "../src/blob-collection";
import { createBlobStore } from "../src/blobs";
import { invites, media, nodes, shares, user, versions } from "../src/db/schema";
import { expireTrash } from "../src/files/trash";
import { startServer, type TestServer } from "./harness";

const DAY = 24 * 60 * 60 * 1000;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server?.stop());

const call = (path: string, cookie: string, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { cookie, ...init.headers } });
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const folder = async (cookie: string, name: string, parentId: string | null = null) =>
  nodeSchema.parse(await (await call("/api/folders", cookie, json("POST", { name, parentId }))).json());
const upload = async (cookie: string, name: string, content: string, parentId?: string) => {
  const body = new FormData();
  body.set("file", new File([content], name));
  if (parentId) body.set("parentId", parentId);
  return nodeSchema.parse(await (await call("/api/files", cookie, { method: "POST", body })).json());
};
const trash = async (cookie: string, id: string) =>
  expect((await call(`/api/nodes/${id}/trash`, cookie, { method: "POST" })).status).toBe(200);
const restore = (cookie: string, id: string) => call(`/api/nodes/${id}/restore`, cookie, { method: "POST" });
const remove = (cookie: string, id: string) => call(`/api/nodes/${id}`, cookie, { method: "DELETE" });
const trashNames = async (cookie: string) =>
  nodeSchema
    .array()
    .parse(await (await call("/api/trash", cookie)).json())
    .map((node) => node.name)
    .sort();
const exists = (id: string) => server.db.select().from(nodes).where(eq(nodes.id, id)).get() !== undefined;
/** Ein Ordner im Papierkorb mit `depth` Ebenen, direkt in der Datenbank: Über die API dauert es zu lange. */
const deepTrash = (email: string, depth: number, trashedAt: Date): string => {
  const owner = server.db.select().from(user).where(eq(user.email, email)).get();
  if (!owner) throw new Error("no account");
  const ids = Array.from({ length: depth }, () => crypto.randomUUID());
  server.db.transaction((tx) => {
    ids.forEach((id, level) => {
      tx.insert(nodes)
        .values({
          id,
          kind: "folder",
          ownerId: owner.id,
          parentId: ids[level - 1] ?? null,
          name: `Ebene ${level}`,
          nameKey: `ebene ${level}`,
          trashedAt,
          trashRoot: level === 0,
        })
        .run();
    });
  });
  return ids[0] as string;
};
const trashedAgo = (id: string, ms: number) =>
  server.db
    .update(nodes)
    .set({ trashedAt: new Date(Date.now() - ms) })
    .where(eq(nodes.id, id))
    .run();

describe("deleting for good", () => {
  it("removes the file with its versions, images, shares and links, and then its bytes", async () => {
    const anna = await server.signUp("TAnna");
    await server.signUp("TBen");
    const file = await upload(anna, "Geheim.txt", "erste Fassung");
    await call(`/api/files/${file.id}/content`, anna, { method: "PUT", body: "zweite Fassung" });
    const image = mediaSchema.parse(
      await (await call(`/api/files/${file.id}/media`, anna, { method: "POST", body: PNG })).json(),
    );
    await call(
      `/api/nodes/${file.id}/shares`,
      anna,
      json("PUT", { email: "tben@example.org", role: "view" }),
    );
    await call(`/api/nodes/${file.id}/invites`, anna, json("POST", { role: "view", days: 7 }));
    const keys = [
      ...server.db.select().from(versions).where(eq(versions.fileId, file.id)).all(),
      ...server.db.select().from(media).where(eq(media.fileId, file.id)).all(),
    ].map((row) => row.sha256);
    expect(keys).toHaveLength(3);
    expect(image.name.startsWith(keys[2] ?? "-")).toBe(true);
    expect(server.db.select().from(shares).where(eq(shares.nodeId, file.id)).all()).toHaveLength(1);
    expect(server.db.select().from(invites).where(eq(invites.nodeId, file.id)).all()).toHaveLength(1);

    await trash(anna, file.id);
    expect((await remove(anna, file.id)).status).toBe(200);

    expect(await trashNames(anna)).toEqual([]);
    expect(server.db.select().from(versions).where(eq(versions.fileId, file.id)).all()).toEqual([]);
    expect(server.db.select().from(media).where(eq(media.fileId, file.id)).all()).toEqual([]);
    expect(server.db.select().from(shares).where(eq(shares.nodeId, file.id)).all()).toEqual([]);
    expect(server.db.select().from(invites).where(eq(invites.nodeId, file.id)).all()).toEqual([]);
    const { usage } = storageSchema.parse(await (await call("/api/storage", anna)).json());
    expect(usage).toEqual({ files: 0, versions: 0, trash: 0 });

    const blobs = createBlobStore(`${server.dataDir}/blobs`);
    await collectBlobs(server.db, blobs, new Date(Date.now() + BLOB_GRACE_MS + 1000));
    const left = (await blobs.list()).map(({ sha256 }) => sha256);
    expect(keys.filter((key) => left.includes(key))).toEqual([]);
  });

  it("only takes what is in the trash, and only the owner's entry", async () => {
    const owner = await server.signUp("TOwner");
    const editor = await server.signUp("TEditor");
    const place = await folder(owner, "Ablage");
    const file = await upload(owner, "Notiz.txt", "x", place.id);
    await call(
      `/api/nodes/${place.id}/shares`,
      owner,
      json("PUT", { email: "teditor@example.org", role: "edit" }),
    );

    const active = await remove(owner, file.id);
    expect(active.status).toBe(404);
    expect(await active.json()).toMatchObject({ error: { code: "not_in_trash" } });

    await trash(owner, place.id);
    // Unter dem Eintrag, kein eigener: Die Datei liegt nur mit ihrem Ordner im Papierkorb.
    expect((await remove(owner, file.id)).status).toBe(404);
    expect((await remove(editor, place.id)).status).toBe(404);
    expect((await call("/api/trash", editor, { method: "DELETE" })).status).toBe(200);
    expect(exists(place.id) && exists(file.id)).toBe(true);

    expect((await remove(owner, place.id)).status).toBe(200);
    expect(exists(place.id) || exists(file.id)).toBe(false);
  });

  it("keeps what was in the trash on its own before its folder", async () => {
    const cookie = await server.signUp("TNested");
    const top = await folder(cookie, "Oben");
    const inner = await folder(cookie, "Innen", top.id);
    const deep = await folder(cookie, "Tief", inner.id);
    const early = await upload(cookie, "Früher.txt", "bleibt", deep.id);
    const late = await upload(cookie, "Später.txt", "geht", deep.id);
    await trash(cookie, early.id);
    await trash(cookie, inner.id);

    expect((await remove(cookie, inner.id)).status).toBe(200);
    expect(await trashNames(cookie)).toEqual(["Früher.txt"]);
    expect(exists(late.id)).toBe(false);
    // Es rückt an die Stelle des gelöschten Ordners und kommt dorthin zurück.
    const back = await restore(cookie, early.id);
    expect(back.status).toBe(200);
    expect(await back.json()).toMatchObject({ parentId: top.id });
  });

  it("empties the whole trash and leaves everything else", async () => {
    const cookie = await server.signUp("TClear");
    const other = await server.signUp("TOther");
    const kept = await upload(cookie, "Bleibt.txt", "1");
    const outer = await folder(cookie, "Ordner");
    const inside = await upload(cookie, "Darin.txt", "2", outer.id);
    const foreign = await upload(other, "Fremd.txt", "3");
    await trash(cookie, inside.id);
    await trash(cookie, outer.id);
    await trash(other, foreign.id);

    expect((await call("/api/trash", cookie, { method: "DELETE" })).status).toBe(200);
    expect(await trashNames(cookie)).toEqual([]);
    expect(exists(kept.id)).toBe(true);
    expect(exists(inside.id)).toBe(false);
    expect(await trashNames(other)).toEqual(["Fremd.txt"]);
  });

  // SQLite bricht einen Fremdschlüssel nach 1000 Ebenen ab (SQLITE_MAX_TRIGGER_DEPTH).
  it("deletes folders nested deeper than a foreign key follows", async () => {
    const cookie = await server.signUp("TDeep");
    const one = deepTrash("tdeep@example.org", 1100, new Date());
    const status = (await remove(cookie, one)).status;
    const another = deepTrash("tdeep@example.org", 1100, new Date());
    const cleared = (await call("/api/trash", cookie, { method: "DELETE" })).status;
    expect([status, cleared]).toEqual([200, 200]);
    expect(exists(one) || exists(another)).toBe(false);
    const { usage } = storageSchema.parse(await (await call("/api/storage", cookie)).json());
    expect(usage).toEqual({ files: 0, versions: 0, trash: 0 });
  });

  it("answers 404 for an image whose file is deleted while its bytes are stored", async () => {
    let meanwhile = async () => {};
    const slow = await startServer({
      wrapBlobs: (blobs) => ({
        ...blobs,
        put: async (bytes) => {
          const sha256 = await blobs.put(bytes);
          await meanwhile();
          return sha256;
        },
      }),
    });
    try {
      const cookie = await slow.signUp("TSlow");
      const ask = (path: string, init: RequestInit) =>
        slow.app.request(path, { ...init, headers: { cookie, ...init.headers } });
      const file = nodeSchema.parse(
        await (
          await ask("/api/files/blank", json("POST", { name: "Brief", parentId: null, format: "docx" }))
        ).json(),
      );
      meanwhile = async () => {
        await ask(`/api/nodes/${file.id}/trash`, { method: "POST" });
        await ask(`/api/nodes/${file.id}`, { method: "DELETE" });
      };
      expect((await ask(`/api/files/${file.id}/media`, { method: "POST", body: PNG })).status).toBe(404);
    } finally {
      await slow.stop();
    }
  });

  it("refuses a token that may only read", async () => {
    const cookie = await server.signUp("TToken");
    const file = await upload(cookie, "Notiz.txt", "x");
    await trash(cookie, file.id);
    const account = server.db.select().from(user).where(eq(user.email, "ttoken@example.org")).get();
    if (!account) throw new Error("no account");
    const { token } = createToken(server.db, account.id, { name: "Lesen", scope: "read", days: 30 });
    for (const path of [`/api/nodes/${file.id}`, "/api/trash"]) {
      const reply = await server.app.request(path, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(reply.status).toBe(403);
    }
    expect(exists(file.id)).toBe(true);
  });
});

describe("the trash's expiry", () => {
  it("deletes only what has been in the trash for longer, and nothing when it is off", async () => {
    const cookie = await server.signUp("TExpiry");
    const old = await upload(cookie, "Alt.txt", "1");
    const young = await upload(cookie, "Jung.txt", "2");
    const active = await upload(cookie, "Aktiv.txt", "3");
    await trash(cookie, old.id);
    await trash(cookie, young.id);
    trashedAgo(old.id, 31 * DAY);
    trashedAgo(young.id, 29 * DAY);

    expect(expireTrash(server.db, 0, new Date())).toBe(0);
    expect(exists(old.id)).toBe(true);
    expect(expireTrash(server.db, 30, new Date())).toBe(1);
    expect(await trashNames(cookie)).toEqual(["Jung.txt"]);
    expect(exists(active.id)).toBe(true);
  });

  it("goes on for everyone when one account nested its folders very deep", async () => {
    await server.signUp("TDigger");
    const cookie = await server.signUp("TNeighbour");
    const old = await upload(cookie, "Alt.txt", "1");
    await trash(cookie, old.id);
    trashedAgo(old.id, 31 * DAY);
    const deep = deepTrash("tdigger@example.org", 1100, new Date(Date.now() - 31 * DAY));

    expect(expireTrash(server.db, 30, new Date())).toBe(2);
    expect(exists(old.id) || exists(deep)).toBe(false);
  });
});
