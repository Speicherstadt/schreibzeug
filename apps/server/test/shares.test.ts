/**
 * Rollen, Freigaben auf Ordnern, Widerruf, Papierkorb, die Markierung unbestätigter Adressen und die
 * Suche (was wer findet, mit Pfad).
 */

import {
  folderListingSchema,
  nodeSchema,
  SEARCH_LIMIT,
  searchResultSchema,
  sharedNodeSchema,
  shareSchema,
} from "@schreibzeug/files-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { startServer, type TestServer } from "./harness";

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

const createFolder = async (cookie: string, name: string, parentId: string | null = null) =>
  nodeSchema.parse(await (await call("/api/folders", cookie, json("POST", { name, parentId }))).json());

const createDocument = async (cookie: string, name: string, parentId: string | null) =>
  nodeSchema.parse(
    await (await call("/api/files/blank", cookie, json("POST", { name, parentId, format: "docx" }))).json(),
  );

const share = (cookie: string, id: string, email: string, role: "edit" | "view") =>
  call(`/api/nodes/${id}/shares`, cookie, json("PUT", { email, role }));

const listing = async (cookie: string, parent: string) =>
  folderListingSchema.parse(await (await call(`/api/nodes?parent=${parent}`, cookie)).json());

/** Three accounts per test: the owner, someone it is shared with, and someone else. */
const people = async (prefix: string) => ({
  owner: await server.signUp(`${prefix}Owner`),
  guest: await server.signUp(`${prefix}Guest`),
  stranger: await server.signUp(`${prefix}Stranger`),
  guestEmail: `${prefix.toLowerCase()}guest@example.org`,
});

describe("sharing", () => {
  it("marks an account whose address nobody confirmed, for the owner to see", async () => {
    const { owner, guestEmail } = await people("U");
    const folder = await createFolder(owner, "Vertraulich");
    const reply = await share(owner, folder.id, guestEmail, "view");
    expect(z.array(shareSchema).parse(await reply.json())).toMatchObject([
      { email: guestEmail, unverified: true },
    ]);
  });

  it("shares a folder with everything in it, and lists it for the other person", async () => {
    const { owner, guest, stranger, guestEmail } = await people("A");
    const folder = await createFolder(owner, "Projekt");
    const sub = await createFolder(owner, "Entwürfe", folder.id);
    const file = await createDocument(owner, "Brief", sub.id);

    const reply = await share(owner, folder.id, guestEmail.toUpperCase(), "view");
    expect(reply.status).toBe(200);
    expect(z.array(shareSchema).parse(await reply.json())).toMatchObject([
      { name: "AGuest", email: guestEmail, role: "view" },
    ]);

    const shared = z.array(sharedNodeSchema).parse(await (await call("/api/shared", guest)).json());
    expect(shared).toMatchObject([{ id: folder.id, role: "view", ownerName: "AOwner" }]);

    const inside = await listing(guest, sub.id);
    expect(inside.path.map((node) => node.name)).toEqual(["Projekt", "Entwürfe"]);
    expect(inside.children).toMatchObject([{ id: file.id, role: "view" }]);
    expect((await call(`/api/files/${file.id}/content`, guest)).status).toBe(200);

    expect((await call(`/api/nodes/${file.id}`, stranger)).status).toBe(404);
    expect(await (await call("/api/shared", stranger)).json()).toEqual([]);
  });

  it("gives each folder in the path the role the user has on it", async () => {
    const { owner, guest, guestEmail } = await people("P");
    const top = await createFolder(owner, "Projekt");
    const sub = await createFolder(owner, "Entwürfe", top.id);
    await share(owner, top.id, guestEmail, "view");
    await share(owner, sub.id, guestEmail, "edit");

    const inside = await listing(guest, sub.id);
    expect(inside.path).toMatchObject([
      { id: top.id, role: "view" },
      { id: sub.id, role: "edit" },
    ]);
    expect((await listing(owner, sub.id)).path.map((node) => node.role)).toEqual(["owner", "owner"]);
  });

  it("lets a viewer look but not change, and an editor change but not delete or move", async () => {
    const { owner, guest, guestEmail } = await people("B");
    const folder = await createFolder(owner, "Team");
    const file = await createDocument(owner, "Plan", folder.id);
    await share(owner, folder.id, guestEmail, "view");

    const save = () =>
      call(`/api/files/${file.id}/content`, guest, { method: "PUT", body: new Uint8Array([1]) });
    expect((await save()).status).toBe(403);
    expect((await call(`/api/nodes/${file.id}`, guest, json("PATCH", { name: "X.docx" }))).status).toBe(403);
    expect(
      (await call("/api/folders", guest, json("POST", { name: "Neu", parentId: folder.id }))).status,
    ).toBe(403);

    await share(owner, folder.id, guestEmail, "edit");
    expect(nodeSchema.parse(await (await save()).json())).toMatchObject({ version: 2, role: "edit" });
    expect((await call(`/api/nodes/${file.id}`, guest, json("PATCH", { name: "Plan 2.docx" }))).status).toBe(
      200,
    );
    expect((await call(`/api/nodes/${file.id}`, guest, json("PATCH", { parentId: null }))).status).toBe(403);
    expect((await call(`/api/nodes/${file.id}/trash`, guest, { method: "POST" })).status).toBe(403);
    expect((await call(`/api/nodes/${folder.id}/shares`, guest)).status).toBe(403);
  });

  it("lets nobody move their own files into someone else's folder, whatever the share allows", async () => {
    const { owner, guest, guestEmail } = await people("M");
    const folder = await createFolder(owner, "Team");
    await share(owner, folder.id, guestEmail, "edit");
    const own = await createDocument(guest, "Meins", null);
    const reply = await call(`/api/nodes/${own.id}`, guest, json("PATCH", { parentId: folder.id }));
    expect(reply.status).toBe(403);
    expect(await reply.json()).toMatchObject({ error: { code: "move_into_foreign" } });
    expect((await listing(owner, folder.id)).children).toEqual([]);
  });

  it("lets someone renaming a node shared alone learn nothing about the names next to it", async () => {
    const { owner, guest, guestEmail } = await people("R");
    const folder = await createFolder(owner, "Privat");
    const hidden = await createDocument(owner, "Geheim", folder.id);
    const file = await createDocument(owner, "Offen", folder.id);
    const top = await createDocument(owner, "Oben", null);
    await createDocument(owner, "Versteckt", null);
    await share(owner, file.id, guestEmail, "edit");
    await share(owner, top.id, guestEmail, "edit");
    const rename = (id: string, name: string) => call(`/api/nodes/${id}`, guest, json("PATCH", { name }));

    // A hidden sibling's name and a free one get the same answer.
    for (const [id, taken, free] of [
      [file.id, hidden.name, "Frei.docx"],
      [top.id, "Versteckt.docx", "Frei.docx"],
    ] as const) {
      for (const name of [taken, free]) {
        const reply = await rename(id, name);
        expect(reply.status).toBe(403);
        expect(await reply.json()).toMatchObject({ error: { kind: "forbidden" } });
      }
    }
    // Only the case changes: no other name is involved.
    expect((await rename(file.id, "OFFEN.docx")).status).toBe(200);
  });

  it("gives what an editor creates in a shared folder to the folder's owner", async () => {
    const { owner, guest, guestEmail } = await people("C");
    const folder = await createFolder(owner, "Gemeinsam");
    await share(owner, folder.id, guestEmail, "edit");

    const created = await createDocument(guest, "Notiz", folder.id);
    expect(created.role).toBe("edit");
    expect((await listing(owner, folder.id)).children).toMatchObject([{ id: created.id, role: "owner" }]);
    expect((await call(`/api/nodes/${created.id}/trash`, owner, { method: "POST" })).status).toBe(200);
  });

  it("puts a viewer's copy into their own files", async () => {
    const { owner, guest, guestEmail } = await people("G");
    const folder = await createFolder(owner, "Nur lesen");
    const file = await createDocument(owner, "Vorlage", folder.id);
    await share(owner, folder.id, guestEmail, "view");
    const reply = await call(`/api/files/${file.id}/copy`, guest, { method: "POST" });
    expect(reply.status).toBe(201);
    expect(nodeSchema.parse(await reply.json())).toMatchObject({
      name: "Vorlage (Kopie).docx",
      parentId: null,
      role: "owner",
    });
  });

  it("takes a share back", async () => {
    const { owner, guest, guestEmail } = await people("D");
    const file = await createDocument(owner, "Geheim", null);
    await share(owner, file.id, guestEmail, "edit");
    const [entry] = z
      .array(shareSchema)
      .parse(await (await call(`/api/nodes/${file.id}/shares`, owner)).json());
    expect(entry).toBeDefined();

    const reply = await call(`/api/nodes/${file.id}/shares/${entry?.userId}`, owner, { method: "DELETE" });
    expect(await reply.json()).toEqual([]);
    expect((await call(`/api/nodes/${file.id}`, guest)).status).toBe(404);
  });

  it("only shares with people who have an account, and not with the owner", async () => {
    const { owner } = await people("E");
    const file = await createDocument(owner, "Brief", null);
    const unknown = await share(owner, file.id, "niemand@example.org", "view");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({
      error: { code: "no_account", message: "Kein Konto mit dieser E-Mail." },
    });
    expect((await share(owner, file.id, "eowner@example.org", "view")).status).toBe(400);
  });

  it("hides a shared node in the trash from the other person", async () => {
    const { owner, guest, guestEmail } = await people("F");
    const file = await createDocument(owner, "Alt", null);
    await share(owner, file.id, guestEmail, "view");
    await call(`/api/nodes/${file.id}/trash`, owner, { method: "POST" });
    expect(await (await call("/api/shared", guest)).json()).toEqual([]);
    expect((await call(`/api/nodes/${file.id}`, guest)).status).toBe(404);
  });
});

describe("search", () => {
  const search = async (cookie: string, q: string) =>
    z
      .array(nodeSchema)
      .parse(await (await call(`/api/search?q=${encodeURIComponent(q)}`, cookie)).json())
      .map((node) => `${node.name}:${node.role}`);

  it("finds by part of the name, own and shared, never someone else's", async () => {
    const { owner, guest, stranger, guestEmail } = await people("S");
    const folder = await createFolder(owner, "Übersicht 2026");
    await createDocument(owner, "Übersicht Angebote", folder.id);
    await createDocument(stranger, "Übersicht fremd", null);
    await createDocument(guest, "Meine ÜBERSICHT", null);
    await share(owner, folder.id, guestEmail, "edit");

    expect((await search(guest, "übersicht")).sort()).toEqual([
      "Meine ÜBERSICHT.docx:owner",
      "Übersicht 2026:edit",
      "Übersicht Angebote.docx:edit",
    ]);
    expect(await search(stranger, "angebote")).toEqual([]);
  });

  it("takes % and _ literally and leaves out the trash", async () => {
    const { owner } = await people("T");
    await createDocument(owner, "100% sicher", null);
    const gone = await createDocument(owner, "100 Punkte", null);
    await call(`/api/nodes/${gone.id}/trash`, owner, { method: "POST" });
    expect(await search(owner, "100%")).toEqual(["100% sicher.docx:owner"]);
    expect(await search(owner, "100")).toEqual(["100% sicher.docx:owner"]);
    expect((await call("/api/search?q=%20", owner)).status).toBe(400);
  });

  it("tells exactly SEARCH_LIMIT hits from more than that", async () => {
    const { owner } = await people("L");
    const many = async (prefix: string, count: number) => {
      for (let index = 0; index < count; index++) await createFolder(owner, `${prefix} ${index}`);
      return (await search(owner, prefix)).length;
    };
    // Exactly as many as the limit: nothing was cut, so the answer must differ from one with more.
    expect(await many("Genau", SEARCH_LIMIT)).not.toBe(await many("Mehr", SEARCH_LIMIT + 1));
  });

  it("names the folders a result lies in, from where the user can see them", async () => {
    const { owner, guest, guestEmail } = await people("W");
    const top = await createFolder(owner, "Kunden");
    const inner = await createFolder(owner, "Meyer", top.id);
    await createDocument(owner, "Pfad Angebot", inner.id);
    await createDocument(owner, "Pfad oben", null);
    await share(owner, inner.id, guestEmail, "view");
    const paths = async (cookie: string) =>
      z
        .array(searchResultSchema)
        .parse(await (await call("/api/search?q=pfad", cookie)).json())
        .map((node) => `${node.name}:${node.path.join("/")}`)
        .sort();

    expect(await paths(owner)).toEqual(["Pfad Angebot.docx:Kunden/Meyer", "Pfad oben.docx:"]);
    expect(await paths(guest)).toEqual(["Pfad Angebot.docx:Meyer"]);
  });
});
