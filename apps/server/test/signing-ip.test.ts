import { Database as SQLite } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type SignatureRequest, signatureEventSchema, signatureRequestSchema } from "@schreibzeug/files-api";
import { formular } from "@schreibzeug/pdf-sign/testing/pdfs";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { CLIENT_IP_HEADER } from "../src/auth/client-ip";
import { readConfig } from "../src/config";
import { signatureEvents } from "../src/db/schema";
import { hiddenIpsNote } from "../src/signing/events";
import { startServer, type TestServer } from "./harness";

/**
 * Ob das Protokoll eines Vorgangs IP-Adressen speichert, entscheidet der Betreiber
 * (SCHREIBZEUG_SIGNING_LOG_IP, #81); ohne die Einstellung nicht.
 */

const IP = "198.51.100.7";
const HEADERS = {
  origin: "http://localhost",
  "content-type": "application/json",
  [CLIENT_IP_HEADER]: IP,
};

let server: TestServer;
afterEach(() => server?.stop());

const call = (path: string, init: RequestInit = {}, cookie = "") =>
  server.app.request(path, { ...init, headers: { ...HEADERS, cookie } });

/** Olga bittet Anna und Bernd um ihre Unterschrift. */
const openRequest = async () => {
  const owner = await server.signUp("Olga");
  const form = new FormData();
  form.append("file", new File([formular as Uint8Array<ArrayBuffer>], "Vertrag.pdf"));
  const uploaded = await server.app.request("/api/files", {
    method: "POST",
    body: form,
    headers: { cookie: owner, origin: "http://localhost" },
  });
  const file = (await uploaded.json()) as { id: string; version: number };
  const create = async (): Promise<SignatureRequest> => {
    const signers = [
      { name: "Anna", fields: [{ page: 0, x: 0.1, y: 0.8, width: 0.3, height: 0.08 }] },
      { name: "Bernd", fields: [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }] },
    ];
    const body = JSON.stringify({ version: file.version, days: 7, signers });
    const answer = await call(`/api/files/${file.id}/signature-requests`, { method: "POST", body }, owner);
    return signatureRequestSchema.parse(await answer.json());
  };
  const request = await create();
  const link = (at: number) => `/api/sign/${request.signers[at]?.token}`;
  return { owner, create, request, link };
};

/** Ein Vorgang, den Anna unterschreibt und Bernd ablehnt, und einer, den Olga abbricht: jede Stelle, die eine Adresse kennt. */
const everyEvent = async () => {
  const { owner, create, request, link } = await openRequest();
  const view = (await (await call(link(0))).json()) as { logsIp: boolean };
  const strokes = [
    [
      { x: 0, y: 0 },
      { x: 10, y: 5 },
    ],
  ];
  const signed = await call(`${link(0)}/sign`, { method: "POST", body: JSON.stringify({ strokes }) });
  expect(signed.status, await signed.clone().text()).toBe(200);
  expect((await call(`${link(1)}/decline`, { method: "POST", body: "{}" })).status).toBe(200);
  const cancelled = await create();
  expect((await call(`/api/signature-requests/${cancelled.id}`, { method: "DELETE" }, owner)).status).toBe(
    200,
  );
  const log = async (id: string) =>
    signatureEventSchema
      .array()
      .parse(await (await call(`/api/signature-requests/${id}/events`, {}, owner)).json())
      .map(({ kind, ip }) => [kind, ip]);
  return { view, shown: async () => [...(await log(request.id)), ...(await log(cancelled.id))] };
};
const KINDS = ["created", "opened", "signed", "declined", "created", "cancelled"];
const stored = () =>
  server.db
    .select({ ip: signatureEvents.ip })
    .from(signatureEvents)
    .all()
    .map(({ ip }) => ip);

/** Die Dateien im Datenordner, in deren Bytes die Adresse steht: Datenbank, WAL und Blobs. */
const filesWithIp = () =>
  readdirSync(server.dataDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path).includes(IP))
    .map((path) => path.slice(server.dataDir.length + 1));

/** Der Befehl, den die Doku zum Löschen nennt; er läuft in einer SQLite ohne unsere Einstellungen. */
const documentedDeletion = () =>
  /`sqlite3 schreibzeug\.db "([^"]+)"`/.exec(
    readFileSync(join(import.meta.dirname, "../../../docs/server-setup.md"), "utf8"),
  )?.[1] ?? "";

describe("IP addresses in the log of a signature request", () => {
  it("are not stored unless the operator asks for them, and the page to sign knows", async () => {
    server = await startServer();
    const { view, shown } = await everyEvent();
    expect(view.logsIp).toBe(false);
    expect(stored()).toEqual(KINDS.map(() => null));
    expect(await shown()).toEqual(KINDS.map((kind) => [kind, null]));
    expect(hiddenIpsNote(server.db)).toBeNull();
    expect(filesWithIp()).toEqual([]);
  });

  it("are stored and shown to the owner with the setting, and the page to sign knows", async () => {
    server = await startServer({ logSigningIp: true });
    const { view, shown } = await everyEvent();
    expect(view.logsIp).toBe(true);
    expect(stored()).toEqual(KINDS.map(() => IP));
    expect(await shown()).toEqual(KINDS.map((kind) => [kind, IP]));
  });

  it("stay stored but are shown to no one once the setting is off again, and the server says so", async () => {
    server = await startServer();
    const { shown } = await everyEvent();
    server.db.update(signatureEvents).set({ ip: IP }).run();
    expect(await shown()).toEqual(KINDS.map((kind) => [kind, null]));
    expect(stored()).toEqual(KINDS.map(() => IP));
    expect(hiddenIpsNote(server.db)).toContain(`${KINDS.length} IP addresses`);
    expect(hiddenIpsNote(server.db)).toContain("SCHREIBZEUG_SIGNING_LOG_IP");
    expect(hiddenIpsNote(server.db)).not.toContain(IP);
  });

  it("are still named on the page to sign, off again, to someone whose address is stored from before", async () => {
    server = await startServer();
    const { link } = await openRequest();
    const logsIp = async (at: number) =>
      ((await (await call(link(at))).json()) as { logsIp: boolean }).logsIp;
    expect(await logsIp(0)).toBe(false);
    // So steht es nach einem Start mit der Einstellung da: Anna hat ihren Link geöffnet, Bernd noch nicht.
    server.db.update(signatureEvents).set({ ip: IP }).where(eq(signatureEvents.kind, "opened")).run();
    expect(await logsIp(0)).toBe(true);
    expect(await logsIp(1)).toBe(false);
  });

  it("are gone from the files too after the command the documentation names", async () => {
    server = await startServer({ logSigningIp: true });
    const { request } = await openRequest();
    // Viele: In einer einzigen Seite überschriebe SQLite die alten Bytes meist von selbst.
    const event = { requestId: request.id, kind: "created" as const, at: new Date(), ip: IP };
    server.db
      .insert(signatureEvents)
      .values(Array.from({ length: 500 }, () => event))
      .run();
    server.db.$client.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    expect(filesWithIp()).toContain("schreibzeug.db");
    const command = new SQLite(join(server.dataDir, "schreibzeug.db"));
    command.exec(documentedDeletion());
    command.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    command.close();
    expect(stored().filter(Boolean)).toEqual([]);
    expect(filesWithIp()).toEqual([]);
  });

  it("are off by default, also with the empty value Compose passes on", () => {
    const read = (value?: string) => {
      const config = readConfig(value === undefined ? {} : { SCHREIBZEUG_SIGNING_LOG_IP: value });
      return config.ok ? config.value.logSigningIp : config.error;
    };
    expect([undefined, "", "false", "0", "true", "1"].map(read)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
    // Was nicht eindeutig ist, hält den Start auf, statt still an oder aus zu heißen.
    for (const typo of ["ja", "TRUE", "True", " true", "yes", "on", "ture"])
      expect(read(typo), typo).toContain("SCHREIBZEUG_SIGNING_LOG_IP");
  });
});
