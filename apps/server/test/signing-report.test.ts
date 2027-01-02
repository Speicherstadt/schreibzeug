import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FileNode,
  nodeSchema,
  type SignatureEvent,
  type SignatureRequest,
  signatureEventSchema,
  signatureRequestSchema,
} from "@schreibzeug/files-api";
import { checkSignatures } from "@schreibzeug/pdf-sign";
import { formular, hasPoppler, tempFile } from "@schreibzeug/pdf-sign/testing/pdfs";
import { eq, sql } from "drizzle-orm";
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLIENT_IP_HEADER } from "../src/auth/client-ip";
import { sha256Of } from "../src/blobs";
import { migrateDatabase } from "../src/db/database";
import { signatureEvents, signatureRequests } from "../src/db/schema";
import { reportPagesFor } from "../src/signing/report";
import { startServer, type TestServer } from "./harness";
import { databaseUpTo } from "./migration-harness";

/**
 * Protokoll und Prüfbericht eines Vorgangs (#81, Schritt 3): wer was wann tat, für den Eigentümer mit
 * IP-Adresse, wenn der Betreiber sie will (signing-ip.test.ts), im fertigen PDF nie, und alle Signaturen
 * bleiben gültig.
 */

const SELF = "http://localhost";
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];
const field = (page: number) => ({ page, x: 0.5, y: 0.8, width: 0.3, height: 0.08 });
const anna = { name: "Anna Berger", email: "anna@example.org", fields: [field(0)] };
const bernd = { name: "Bernd Krause", email: "bernd@example.org", fields: [field(1)] };
const OWNER_IP = "192.0.2.1";
const GUEST_IP = "198.51.100.7";

let server: TestServer;
let owner: string;
let stranger: string;
beforeAll(async () => {
  server = await startServer({ logSigningIp: true });
  owner = await server.signUp("Olga");
  stranger = await server.signUp("Fremd");
});
afterAll(() => server?.stop());

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const call = (path: string, headers: Record<string, string>, init: RequestInit = {}) =>
  server.app.request(path, {
    ...init,
    headers: {
      origin: SELF,
      ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
      ...headers,
    },
  });
const asOwner = () => ({ cookie: owner, [CLIENT_IP_HEADER]: OWNER_IP });
const asGuest = { [CLIENT_IP_HEADER]: GUEST_IP };

const upload = async (name: string, pdf: Uint8Array): Promise<FileNode> => {
  const form = new FormData();
  form.append("file", new File([pdf as Uint8Array<ArrayBuffer>], name));
  return nodeSchema.parse(await (await call("/api/files", asOwner(), { method: "POST", body: form })).json());
};
const newRequest = async (name: string, signers: object[] = [anna, bernd], pdf: Uint8Array = formular) => {
  const file = await upload(name, pdf);
  const response = await call(
    `/api/files/${file.id}/signature-requests`,
    asOwner(),
    post({ signers, days: 7, version: file.version }),
  );
  expect(response.status, await response.clone().text()).toBe(201);
  return signatureRequestSchema.parse(await response.json());
};
const linkOf = (request: SignatureRequest, index: number) => `/api/sign/${request.signers[index]?.token}`;
const open = (request: SignatureRequest, index: number, headers: Record<string, string> = asGuest) =>
  call(linkOf(request, index), headers);
const sign = async (request: SignatureRequest, index: number, headers: Record<string, string> = asGuest) => {
  const response = await call(`${linkOf(request, index)}/sign`, headers, post({ strokes: STROKES }));
  expect(response.status, await response.clone().text()).toBe(200);
};
const logOf = async (request: SignatureRequest): Promise<SignatureEvent[]> =>
  signatureEventSchema
    .array()
    .parse(await (await call(`/api/signature-requests/${request.id}/events`, asOwner())).json());
const listed = async (request: SignatureRequest) =>
  signatureRequestSchema
    .array()
    .parse(await (await call(`/api/files/${request.fileId}/signature-requests`, asOwner())).json())
    .find(({ id }) => id === request.id);
const contentOf = async (fileId: string | null | undefined) =>
  new Uint8Array(await (await call(`/api/files/${fileId}/content`, asOwner())).arrayBuffer());
const nameOf = async (fileId: string | null | undefined) =>
  nodeSchema.parse(await (await call(`/api/nodes/${fileId}`, asOwner())).json()).name;

/** Der Text einer Seite samt Anmerkungen, ohne Zeilenumbrüche; Poppler liest, was ein Leser zeigt. */
const textOf = (pdf: Uint8Array, page: number) =>
  execFileSync("pdftotext", ["-f", `${page}`, "-l", `${page}`, tempFile(pdf, "bericht.pdf"), "-"], {
    encoding: "utf8",
  }).replace(/\s+/g, " ");
const pdfsig = (pdf: Uint8Array) =>
  execFileSync("pdfsig", ["-nocert", tempFile(pdf, "bericht.pdf")], { encoding: "utf8" });

/** Die Stände einer Datei aus inkrementellen Updates: jeweils bis zu einem %%EOF (ISO 32000-1 7.5.6). */
const revisionsOf = (pdf: Uint8Array) =>
  Array.from(new TextDecoder("latin1").decode(pdf).matchAll(/%%EOF\n?/g), (match) =>
    sha256Of(pdf.subarray(0, match.index + match[0].length)),
  );

describe("the log of a request", () => {
  it("records who did what when, from which address, and over which state of the PDF", async () => {
    const request = await newRequest("Protokoll.pdf");
    await open(request, 0);
    await open(request, 0);
    await sign(request, 0);
    const declined = await call(`${linkOf(request, 1)}/decline`, asGuest, post({ reason: "zu teuer" }));
    expect(declined.status).toBe(200);
    const log = await logOf(request);
    expect(log.map(({ kind, signerName, ip }) => [kind, signerName, ip])).toEqual([
      ["created", null, OWNER_IP],
      ["opened", "Anna Berger", GUEST_IP],
      ["signed", "Anna Berger", GUEST_IP],
      ["declined", "Bernd Krause", GUEST_IP],
    ]);
    const [created, opened, signed, end] = log;
    expect(created?.sha256).toBe(sha256Of(formular));
    // Unterschrieben hat Anna, was sie vor sich hatte; Bernd lehnte ab, was danach vorlag.
    expect(signed?.sha256).toBe(opened?.sha256);
    expect(end?.sha256).not.toBe(signed?.sha256);
  });

  it("says when the requester's own browser opened a link, and still records the person's first time", async () => {
    const request = await newRequest("Vor Ort.pdf");
    await open(request, 0, asOwner());
    await open(request, 0, { ...asGuest, cookie: stranger });
    await sign(request, 0, asOwner());
    expect((await logOf(request)).map(({ kind, byRequester }) => [kind, byRequester])).toEqual([
      ["created", true],
      ["opened", true],
      ["opened", false],
      ["signed", true],
    ]);
  });

  it("ends with the cancellation, once, or with the deadline that ran out", async () => {
    const cancelled = await newRequest("Abbruch.pdf");
    const cancel = () => call(`/api/signature-requests/${cancelled.id}`, asOwner(), { method: "DELETE" });
    await cancel();
    await cancel();
    expect((await logOf(cancelled)).map(({ kind, ip }) => [kind, ip])).toEqual([
      ["created", OWNER_IP],
      ["cancelled", OWNER_IP],
    ]);

    const expired = await newRequest("Frist.pdf");
    const past = new Date(Date.now() - 1000);
    server.db
      .update(signatureRequests)
      .set({ expiresAt: past })
      .where(eq(signatureRequests.id, expired.id))
      .run();
    expect(await open(expired, 0)).toMatchObject({ status: 404 });
    expect((await logOf(expired)).map(({ kind, at }) => [kind, at]).at(-1)).toEqual([
      "expired",
      past.toISOString(),
    ]);
  });

  it("is only for the owner of the file, not for guests, others or a key that only reads", async () => {
    const request = await newRequest("Nur Olga.pdf");
    const path = `/api/signature-requests/${request.id}/events`;
    expect((await call(path, { cookie: stranger })).status).toBe(404);
    expect((await call(path, {})).status).toBe(401);
    const created = await call("/api/tokens", asOwner(), post({ name: "Lesen", scope: "read", days: 30 }));
    const { secret, token } = (await created.json()) as { secret?: string; token?: string };
    const readOnly = await server.app.request(path, {
      headers: { authorization: `Bearer ${secret ?? token}` },
    });
    expect(readOnly.status).toBe(403);
    // Was ein Gast über seinen Link erfährt, nennt weder Adressen noch das Protokoll.
    expect(await (await open(request, 0)).text()).not.toMatch(/198\.51|192\.0|sha256|events/);
  });

  it("goes with the file, and with it the addresses", async () => {
    const request = await newRequest("Weg damit.pdf");
    await open(request, 0);
    const rows = () =>
      server.db.select().from(signatureEvents).where(eq(signatureEvents.requestId, request.id)).all().length;
    await call(`/api/nodes/${request.fileId}/trash`, asOwner(), { method: "POST" });
    // Im Papierkorb bleibt es, denn die Datei kann zurückkommen.
    expect(rows()).toBe(2);
    expect((await call(`/api/nodes/${request.fileId}`, asOwner(), { method: "DELETE" })).ok).toBe(true);
    expect(rows()).toBe(0);
  });
});

describe("the audit report in the signed PDF", () => {
  it("stands on the last page before the last signature, and every signature stays valid", async () => {
    const request = await newRequest("Vertrag.pdf");
    await open(request, 0);
    await sign(request, 0);
    await sign(request, 1);
    const done = await listed(request);
    expect(done).toMatchObject({ status: "completed", reportFileId: null });
    const pdf = await contentOf(done?.resultFileId);
    expect(await checkSignatures(pdf)).toMatchObject([
      { intact: true, coversWholeFile: false, reason: "Nach der Unterschrift von Anna Berger" },
      { intact: true, coversWholeFile: true, reason: "Nach der Unterschrift von Bernd Krause" },
    ]);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(3);

    // Jeder genannte SHA-256 lässt sich am PDF selbst nachrechnen: Es enthält jeden früheren Stand.
    const sums = (await logOf(request)).map(({ sha256 }) => sha256);
    expect(sums).toHaveLength(4);
    for (const sum of sums) expect(revisionsOf(pdf)).toContain(sum);

    if (!hasPoppler("pdfsig")) return;
    const text = textOf(pdf, 3);
    expect(text).toContain("Prüfbericht / Audit report");
    expect(text).toContain("Vertrag.pdf");
    expect(text).toContain("Olga");
    expect(text).toContain("Vorgang angelegt / Request created");
    expect(text).toContain("Link geöffnet / Link opened: Anna Berger");
    expect(text).toContain("Unterschrieben / Signed: Anna Berger");
    expect(text).toContain("Unterschrieben / Signed: Bernd Krause");
    for (const sum of sums) expect(text).toContain(sum);
    // Weder IP- noch E-Mail-Adressen, auch nicht irgendwo in den Bytes.
    expect(text).not.toMatch(/198\.51|192\.0|@example/);
    expect(pdfsig(pdf).match(/Signature is Valid/g)).toHaveLength(2);
  });

  it("stays empty until everyone has signed", async () => {
    const request = await newRequest("Halb.pdf");
    await sign(request, 0);
    const pdf = new Uint8Array(
      await (await call(`/api/signature-requests/${request.id}/content`, asOwner())).arrayBuffer(),
    );
    if (!hasPoppler("pdfsig")) return;
    expect(textOf(pdf, 3)).toContain("Bis zur letzten Unterschrift ist die Seite leer.");
    expect(textOf(pdf, 3)).not.toContain("Anna Berger");
  });

  it("lies beside a PDF that was signed before, which stays as it was", async () => {
    const before = await server.serverSignature.sign(formular, { reason: "Vorher", date: new Date() });
    if (!before.ok) throw new Error(before.error.message);
    const signedBefore = before.value;
    const request = await newRequest("Zweiter Vertrag.pdf", [anna], signedBefore);
    await open(request, 0);
    await sign(request, 0);
    const done = await listed(request);
    const pdf = await contentOf(done?.resultFileId);
    expect(pdf.subarray(0, signedBefore.length)).toEqual(signedBefore);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
    expect((await checkSignatures(pdf)).map(({ intact }) => intact)).toEqual([true, true]);

    expect(await nameOf(done?.reportFileId)).toBe("Zweiter Vertrag (Prüfbericht).pdf");
    const report = await contentOf(done?.reportFileId);
    expect(await checkSignatures(report)).toMatchObject([
      { intact: true, coversWholeFile: true, reason: "Prüfbericht" },
    ]);
    if (hasPoppler("pdfsig")) {
      expect(textOf(report, 1)).toContain(sha256Of(pdf));
      expect(textOf(report, 1)).toContain("Link geöffnet / Link opened: Anna Berger");
    }
  });

  it("holds ten people with the longest names in any script on the pages set aside for it", async () => {
    const names = ["王", "😀", "W", "Ω", "\u202E", "a b", "ß", "י", "Ж", "\u0308"].map((char) =>
      char.repeat(100).slice(0, 100).trim(),
    );
    const signers = names.map((name, index) => ({
      ...anna,
      name,
      fields: [{ ...field(0), x: 0.05 * index, width: 0.04 }],
    }));
    const request = await newRequest(`${"W".repeat(180)}.pdf`, signers);
    const visits = signers.map((_, index) => index);
    for (const index of visits) {
      await open(request, index, asOwner());
      await open(request, index);
      await sign(request, index, asOwner());
    }
    const done = await listed(request);
    expect(done).toMatchObject({ status: "completed", reportFileId: null });
    const pdf = await contentOf(done?.resultFileId);
    if (hasPoppler("pdfsig")) {
      const pages = Array.from(
        { length: (await PDFDocument.load(pdf)).getPageCount() - 2 },
        (_, at) => at + 3,
      );
      const text = pages.map((page) => textOf(pdf, page)).join(" ");
      expect(text.match(/Unterschrieben \/ Signed:/g)).toHaveLength(10);
      expect(text.match(/Link geöffnet \/ Link opened:/g)).toHaveLength(20);
    }
    expect(await checkSignatures(pdf)).toHaveLength(10);
    expect((await checkSignatures(pdf)).every(({ intact }) => intact)).toBe(true);
  }, 60_000);

  it("fits in any order in which people open and sign, on the pages counted beforehand", async () => {
    // Hohe Blöcke, die zusammenbleiben: Je nach Reihenfolge bleibt unten auf einer Seite mehr Platz frei.
    const names = ["王".repeat(100), "李".repeat(100), "王".repeat(40)];
    const signers = names.map((name, index) => ({
      ...anna,
      name,
      fields: [{ ...field(0), x: 0.1 * index, width: 0.08 }],
    }));
    const request = await newRequest("Reihenfolge.pdf", signers);
    await open(request, 0, asOwner());
    await open(request, 0);
    await sign(request, 0, asOwner());
    await open(request, 1, asOwner());
    await open(request, 2, asOwner());
    await open(request, 1);
    await sign(request, 1, asOwner());
    await open(request, 2);
    await sign(request, 2, asOwner());
    expect(await listed(request)).toMatchObject({ status: "completed", reportFileId: null });
  });

  it("is read out under its title, and a page left over says so too", async () => {
    const signers = [0, 1, 2].map((at) => ({ ...anna, fields: [{ ...field(0), x: 0.1 * at, width: 0.08 }] }));
    const request = await newRequest("Vorgelesen.pdf", signers);
    for (const index of [0, 1, 2]) await sign(request, index);
    const doc = await PDFDocument.load(await contentOf((await listed(request))?.resultFileId));
    const spoken = doc.getPages().flatMap((page) =>
      (page.node.Annots()?.asArray() ?? [])
        .map((ref) => doc.context.lookup(ref, PDFDict))
        .filter((annotation) => annotation.get(PDFName.of("Subtype")) === PDFName.of("Stamp"))
        .map((stamp) => stamp.lookup(PDFName.of("Contents"), PDFHexString).decodeText()),
    );
    expect(spoken).toEqual([
      expect.stringMatching(/^Prüfbericht \/ Audit report\nDokument \/ Document: Vorgelesen\.pdf\n/),
      "Diese Seite wurde nicht gebraucht. / This page was not needed.",
    ]);
  });

  it("fits on one page for two people with usual names", () => {
    expect(reportPagesFor(["Anna Berger", "Bernd Krause"])).toBe(1);
  });
});

describe("migration 0013", () => {
  it("gives requests from before it a log of what is known, and they can still be completed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-migration-"));
    try {
      const connection = await databaseUpTo(dir, 13);
      const { db } = connection;
      db.run(sql`insert into user (id, name, email, email_verified, created_at, updated_at) values
                 ('o', 'Olga', 'olga@example.org', 0, 1, 1)`);
      db.run(sql`insert into nodes (id, owner_id, kind, name, name_key, mime, size, version, created_at, updated_at) values
                 ('f', 'o', 'file', 'Alt.pdf', 'alt.pdf', 'application/pdf', 1, 1, 1, 1)`);
      const request = (id: string, status: string, ended: number | null) =>
        db.run(sql`insert into signature_requests
                   (id, file_id, created_by, version, base_sha256, current_sha256, status, created_at, expires_at, ended_at)
                   values (${id}, 'f', 'o', 1, 'aa', 'bb', ${status}, 100, 9000, ${ended})`);
      request("offen", "open", null);
      request("weg", "cancelled", 400);
      db.run(sql`insert into signature_signers (id, request_id, position, name, email, token, status, signed_at) values
                 ('a', 'offen', 0, 'Anna', 'a@example.org', 't1', 'signed', 200),
                 ('b', 'offen', 1, 'Bernd', 'b@example.org', 't2', 'pending', null)`);
      migrateDatabase(db);
      const events = db.select().from(signatureEvents).all();
      const of = (id: string) =>
        events
          .filter(({ requestId }) => requestId === id)
          .map(({ kind, signerId, at, sha256, byRequester }) => [
            kind,
            signerId,
            at.getTime(),
            sha256,
            byRequester,
          ]);
      expect(of("offen")).toEqual([
        ["created", null, 100, "aa", true],
        ["signed", "a", 200, null, false],
      ]);
      expect(of("weg")).toEqual([
        ["created", null, 100, "aa", true],
        ["cancelled", null, 400, null, true],
      ]);
      // Ihre Kopie hat keine Seite für den Bericht; er kommt als eigene Datei daneben.
      expect(
        db
          .select()
          .from(signatureRequests)
          .all()
          .map((row) => row.reportPages),
      ).toEqual([0, 0]);
      connection.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("completes a request whose copy has no page for the report, with the report beside it", async () => {
    const request = await newRequest("Vor dem Bericht.pdf", [anna, bernd]);
    const { baseSha256 } =
      server.db.select().from(signatureRequests).where(eq(signatureRequests.id, request.id)).get() ?? {};
    // Wie eine Version davor ihn angelegt hat: Die Kopie ist die gespeicherte Version.
    server.db
      .update(signatureRequests)
      .set({ currentSha256: baseSha256 ?? "", reportPages: 0 })
      .where(eq(signatureRequests.id, request.id))
      .run();
    await sign(request, 0);
    await sign(request, 1);
    const done = await listed(request);
    expect((await PDFDocument.load(await contentOf(done?.resultFileId))).getPageCount()).toBe(2);
    expect(await nameOf(done?.reportFileId)).toBe("Vor dem Bericht (Prüfbericht).pdf");
  });
});
