import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type FileNode,
  nodeSchema,
  type SignatureRequest,
  signatureRequestSchema,
} from "@schreibzeug/files-api";
import { addInkSignature, checkSignatures, readIdentity } from "@schreibzeug/pdf-sign";
import { makeP12 } from "@schreibzeug/pdf-sign/testing";
import { makeTsa, type TestTsa } from "@schreibzeug/pdf-sign/testing/openssl";
import { withDecoy } from "@schreibzeug/pdf-sign/testing/pdfs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlobStore } from "../src/blobs";
import { signatureRequests, signatureSigners } from "../src/db/schema";
import { createServerSignature, type ServerSignature } from "../src/signing/server-signature";
import { createTimestamp } from "../src/signing/timestamp";
import { startServer, type TestServer } from "./harness";

/**
 * Die Signatur des Servers nach jeder Unterschrift (#81, Schritt 3): Frühere bleiben gültig, eine
 * spätere Änderung fällt auf (#106, Kriterium 2), und wenn der Server nicht signieren kann, geht keine
 * Unterschrift still verloren und kein unsigniertes PDF hinaus.
 */

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const SELF = "http://localhost";
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];
const field = (page: number) => ({ page, x: 0.5, y: 0.8, width: 0.3, height: 0.08 });
const SIGNERS = [
  { name: "Anna Berger", email: "anna@example.org", fields: [field(0)] },
  { name: "Bernd Krause", email: "bernd@example.org", fields: [field(1)] },
];

const identityFrom = async (name: string, validity?: { notBefore: Date; notAfter: Date }) => {
  const read = await readIdentity(makeP12(name, "geheim", validity), "geheim");
  if (!read.ok) throw new Error(read.error);
  return read.value;
};

/** Der Server signiert mit dem, was hier gerade steht: So lässt sich ein Ausfall mitten im Vorgang nachstellen. */
let current: ServerSignature;
let working: ServerSignature;
let server: TestServer;
let owner: string;
const logged: string[] = [];
const log = (message: string) => logged.push(message);

beforeAll(async () => {
  working = createServerSignature({ identity: await identityFrom("Schreibzeug Test"), log });
  current = working;
  server = await startServer({
    serverSignature: {
      sign: (...args) => current.sign(...args),
      rehearse: (...args) => current.rehearse(...args),
    },
  });
  owner = await server.signUp("Olga");
}, 60_000);
afterAll(() => server?.stop());

/** Ein Teil mit einer anderen Signatur; danach gilt wieder die, die funktioniert. */
const withSignature = async (signature: ServerSignature, run: () => Promise<void>) => {
  current = signature;
  try {
    await run();
  } finally {
    current = working;
  }
};

const call = (path: string, init: RequestInit = {}) =>
  server.app.request(path, {
    ...init,
    headers: { cookie: owner, origin: SELF, "content-type": "application/json" },
  });

const upload = async (name: string, pdf = formular): Promise<FileNode> => {
  const form = new FormData();
  form.append("file", new File([pdf as Uint8Array<ArrayBuffer>], name));
  const headers = { cookie: owner, origin: SELF };
  const response = await server.app.request("/api/files", { method: "POST", headers, body: form });
  return nodeSchema.parse(await response.json());
};

const create = (file: FileNode, signers = SIGNERS) =>
  call(`/api/files/${file.id}/signature-requests`, {
    method: "POST",
    body: JSON.stringify({ signers, days: 7, version: file.version }),
  });

const newRequest = async (name: string, signers = SIGNERS, pdf = formular): Promise<SignatureRequest> => {
  const response = await create(await upload(name, pdf), signers);
  expect(response.status, await response.clone().text()).toBe(201);
  return signatureRequestSchema.parse(await response.json());
};

const sign = (request: SignatureRequest, index: number) =>
  server.app.request(`/api/sign/${request.signers[index]?.token}/sign`, {
    method: "POST",
    headers: { origin: SELF, "content-type": "application/json" },
    body: JSON.stringify({ strokes: STROKES }),
  });

const pdfOf = async (request: SignatureRequest) =>
  new Uint8Array(await (await call(`/api/signature-requests/${request.id}/content`)).arrayBuffer());

const stateOf = (request: SignatureRequest) =>
  server.db.select().from(signatureRequests).where(eq(signatureRequests.id, request.id)).get();
const signerOf = (request: SignatureRequest, index: number) =>
  server.db
    .select()
    .from(signatureSigners)
    .where(eq(signatureSigners.token, request.signers[index]?.token ?? ""))
    .get();

/** Was pdfsig sagt; bei einer ungültigen Signatur endet es ab Poppler 26 mit Exit-Code 1, vorher mit 0. */
const pdfsig = (pdf: Uint8Array) => {
  const file = join(mkdtempSync(join(tmpdir(), "schreibzeug-pdfsig-")), "a.pdf");
  writeFileSync(file, pdf);
  return spawnSync("pdfsig", [file], { encoding: "utf8" }).stdout;
};
const hasPdfsig = (() => {
  try {
    execFileSync("pdfsig", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return Boolean(process.env.CI);
  }
})();

describe("the server's signature", () => {
  it("comes after every signature of a person, and the ones before stay valid", async () => {
    const request = await newRequest("Vertrag.pdf");
    expect((await sign(request, 0)).status).toBe(200);
    const first = await pdfOf(request);
    expect(await checkSignatures(first)).toMatchObject([
      {
        signer: "Schreibzeug Test",
        reason: "Nach der Unterschrift von Anna Berger",
        intact: true,
        coversWholeFile: true,
      },
    ]);
    expect(await (await sign(request, 1)).json()).toEqual({ completed: true });

    const resultFileId = stateOf(request)?.resultFileId;
    const result = new Uint8Array(await (await call(`/api/files/${resultFileId}/content`)).arrayBuffer());
    expect(result.subarray(0, first.length)).toEqual(first);
    expect(await checkSignatures(result)).toMatchObject([
      { reason: "Nach der Unterschrift von Anna Berger", intact: true, coversWholeFile: false },
      { reason: "Nach der Unterschrift von Bernd Krause", intact: true, coversWholeFile: true },
    ]);
    if (hasPdfsig) {
      const shown = pdfsig(result);
      expect(shown.match(/Signature is Valid\./g)).toHaveLength(2);
      expect(shown.match(/Total document signed/g)).toHaveLength(1);
      expect(shown).toContain("ETSI.CAdES.detached");
    }
  });

  it("goes into its own field each time, not into a place the PDF itself brings in its trailer", async () => {
    const request = await newRequest("Köder.pdf", SIGNERS, await withDecoy());
    expect((await sign(request, 0)).status).toBe(200);
    expect(await (await sign(request, 1)).json()).toEqual({ completed: true });
    const result = await pdfOf(request);
    expect(await checkSignatures(result)).toMatchObject([
      { reason: "Nach der Unterschrift von Anna Berger", intact: true, coversWholeFile: false },
      { reason: "Nach der Unterschrift von Bernd Krause", intact: true, coversWholeFile: true },
    ]);
    if (hasPdfsig) expect(pdfsig(result).match(/Signature is Valid\./g)).toHaveLength(2);
  });

  it("makes a later change visible as an invalid signature (#106)", async () => {
    const request = await newRequest("Lieferschein.pdf", SIGNERS.slice(0, 1));
    await sign(request, 0);
    const changed = await pdfOf(request);
    // Ein Zeichen im Inhalt der ersten Fassung, gleich lang: Nur die Signatur kann das bemerken.
    const at = new TextDecoder("latin1").decode(changed).indexOf("Auftragsformular");
    expect(at).toBeGreaterThan(0);
    changed[at] = "B".charCodeAt(0);
    expect((await checkSignatures(changed))[0]).toMatchObject({
      intact: false,
      problem: "Das PDF wurde nach dem Signieren verändert.",
    });
    if (hasPdfsig) expect(pdfsig(changed)).toContain("Digest Mismatch");
  });

  it("shows something appended later as not covered: the signed bytes are still what was signed", async () => {
    const request = await newRequest("Angehängt.pdf", SIGNERS.slice(0, 1));
    await sign(request, 0);
    const extended = await addInkSignature(await pdfOf(request), [field(1)], {
      strokes: STROKES,
      author: "Jemand",
      date: new Date(),
    });
    if (!extended.ok) throw new Error(extended.error);
    expect(await checkSignatures(extended.value)).toMatchObject([{ intact: true, coversWholeFile: false }]);
    if (hasPdfsig) expect(pdfsig(extended.value)).toContain("Not total document signed");
  });

  it("covers what was signed before the update, in a request that was open then", async () => {
    const request = await newRequest("Vor dem Update.pdf");
    // Wie die Version davor: Annas Striche im PDF, ohne Signatur des Servers.
    const inked = await addInkSignature(formular, [field(0)], {
      strokes: STROKES,
      author: "Anna Berger",
      date: new Date(),
    });
    if (!inked.ok) throw new Error(inked.error);
    const sha256 = await createBlobStore(join(server.dataDir, "blobs")).put(inked.value);
    server.db
      .update(signatureRequests)
      .set({ currentSha256: sha256, reportPages: 0 })
      .where(eq(signatureRequests.id, request.id))
      .run();
    server.db
      .update(signatureSigners)
      .set({ status: "signed", signedAt: new Date() })
      .where(eq(signatureSigners.token, request.signers[0]?.token ?? ""))
      .run();

    expect(await (await sign(request, 1)).json()).toEqual({ completed: true });
    const result = await pdfOf(request);
    expect(result.subarray(0, inked.value.length)).toEqual(inked.value);
    expect(await checkSignatures(result)).toMatchObject([{ intact: true, coversWholeFile: true }]);
  });
});

/** Nichts ist festgehalten: Die Person kann es mit demselben Link noch einmal tun. */
const expectNothingRecorded = async (request: SignatureRequest, index: number) => {
  expect(stateOf(request)).toMatchObject({ status: "open", resultFileId: null });
  expect(await checkSignatures(await pdfOf(request))).toEqual([]);
  expect(new TextDecoder("latin1").decode(await pdfOf(request))).not.toContain("/Subtype /Ink");
  expect(signerOf(request, index)).toMatchObject({ status: "pending", signedAt: null });
  expect((await server.app.request(`/api/sign/${request.signers[index]?.token}`)).status).toBe(200);
};

describe("a certificate that is not valid now", () => {
  const day = 24 * 60 * 60 * 1000;
  const expired = async () =>
    createServerSignature({
      identity: await identityFrom("Abgelaufen", {
        notBefore: new Date(Date.now() - 2 * day),
        notAfter: new Date(Date.now() - day),
      }),
      log,
    });

  it("does not sign: the person hears it, nothing is recorded, and it works once there is a new one", async () => {
    const request = await newRequest("Läuft ab.pdf", SIGNERS.slice(0, 1));
    await withSignature(await expired(), async () => {
      const refused = await sign(request, 0);
      expect(refused.status).toBe(500);
      expect(await refused.json()).toMatchObject({ error: { code: "signing_certificate_expired" } });
      await expectNothingRecorded(request, 0);
    });
    expect(logged.at(-1)).toContain("Abgelaufen");
    expect((await sign(request, 0)).status).toBe(200);
  });

  it("does not sign with one that is not valid yet either", async () => {
    const early = createServerSignature({
      identity: await identityFrom("Zu früh", {
        notBefore: new Date(Date.now() + day),
        notAfter: new Date(Date.now() + 2 * day),
      }),
      log,
    });
    expect(await early.sign(formular, { reason: "", date: new Date() })).toMatchObject({
      ok: false,
      error: { code: "signing_certificate_expired" },
    });
  });

  it("lets no request begin that no one could complete", async () => {
    const file = await upload("Ohne Zertifikat.pdf");
    await withSignature(await expired(), async () => {
      const refused = await create(file);
      expect(refused.status).toBe(500);
      expect(await refused.json()).toMatchObject({ error: { code: "signing_certificate_expired" } });
    });
    expect(await (await call(`/api/files/${file.id}/signature-requests`)).json()).toEqual([]);
  });
});

describe("a timestamp service (SCHREIBZEUG_TSA_URL)", () => {
  let tsa: TestTsa;
  let answer: (request: Request) => Promise<Response>;
  let asked = 0;
  let service: ReturnType<typeof Bun.serve>;
  let stamping: ServerSignature;
  let impatient: ServerSignature;

  const granted = async (request: Request) => {
    const reply = tsa.reply(new Uint8Array(await request.arrayBuffer()));
    return new Response(reply as Uint8Array<ArrayBuffer>, {
      headers: { "content-type": "application/timestamp-reply" },
    });
  };

  beforeAll(async () => {
    tsa = makeTsa();
    answer = granted;
    service = Bun.serve({
      port: 0,
      fetch: (request) => {
        asked += 1;
        return answer(request);
      },
    });
    const url = `http://ich:geheimes-passwort@127.0.0.1:${service.port}/tsr?key=geheimer-schluessel`;
    const identity = await identityFrom("Mit Zeitstempel");
    const stampingWith = (limit: { timeoutMs?: number }) =>
      createServerSignature({ identity, timestamp: createTimestamp({ url, log, ...limit }), log });
    stamping = stampingWith({});
    // Nur für den Dienst, der nicht antwortet: Eine gültige Antwort braucht auf einem langsamen Rechner länger.
    impatient = stampingWith({ timeoutMs: 300 });
  }, 60_000);
  afterAll(() => service?.stop(true));

  it("stamps every signature, and not the rehearsal when the request begins", async () => {
    await withSignature(stamping, async () => {
      const contentType: (string | null)[] = [];
      answer = (request) => {
        contentType.push(
          request.method,
          request.headers.get("content-type"),
          request.headers.get("authorization"),
        );
        return granted(request);
      };
      const before = asked;
      const request = await newRequest("Zeitstempel.pdf", SIGNERS.slice(0, 1));
      expect(asked).toBe(before);
      expect((await sign(request, 0)).status).toBe(200);
      expect(asked).toBe(before + 1);
      const basic = `Basic ${Buffer.from("ich:geheimes-passwort").toString("base64")}`;
      expect(contentType).toEqual(["POST", "application/timestamp-query", basic]);
      const pdf = await pdfOf(request);
      expect(await checkSignatures(pdf)).toMatchObject([{ intact: true, coversWholeFile: true }]);
      // id-aa-timeStampToken (1.2.840.113549.1.9.16.2.14) in /Contents.
      expect(new TextDecoder("latin1").decode(pdf)).toContain("060b2a864886f70d010910020e");
      if (hasPdfsig) expect(pdfsig(pdf)).toContain("Signature is Valid.");
    });
  });

  it("without an answer that holds, nothing is recorded, and the address stays out of the log", async () => {
    await withSignature(stamping, async () => {
      const request = await newRequest("Dienst weg.pdf", SIGNERS.slice(0, 1));
      const failures: [string, typeof answer][] = [
        ["503", async () => new Response("überlastet", { status: 503 })],
        ["302", async () => new Response(null, { status: 302, headers: { location: "/anderswo" } })],
        ["unreadable", async () => new Response("<html>")],
        ["too large", async () => new Response(new Uint8Array(1024 * 1024))],
        ["TimeoutError", () => Bun.sleep(1000).then(() => new Response())],
        // Ein Token für etwas anderes: die Antwort auf eine frühere Anfrage.
        ["imprint", async () => new Response(tsa.reply(await otherQuery()) as Uint8Array<ArrayBuffer>)],
      ];
      for (const [reason, failing] of failures) {
        answer = failing;
        current = reason === "TimeoutError" ? impatient : stamping;
        const refused = await sign(request, 0);
        expect(refused.status, reason).toBe(502);
        expect(await refused.json()).toMatchObject({
          error: { kind: "upstream_failed", code: "no_timestamp" },
        });
        await expectNothingRecorded(request, 0);
        expect(logged.at(-1)).toContain(reason);
      }
      expect(logged.join("\n")).not.toMatch(/geheim|127\.0\.0\.1/);
      answer = granted;
      current = stamping;
      expect((await sign(request, 0)).status).toBe(200);
    });
  });
});

describe("the server's log", () => {
  it("says why a PDF could not be signed, also when the timestamp does not fit into its place", async () => {
    // 20 KB, die sich als ASN.1 lesen lassen: ein OCTET STRING. Der Platz hat 16 KB.
    const huge = Uint8Array.from([0x04, 0x82, 0x50, 0x00, ...new Uint8Array(0x5000)]);
    const signature = createServerSignature({
      identity: await identityFrom("Zu groß"),
      timestamp: async () => huge,
      log,
    });
    const refused = await signature.sign(formular, { reason: "", date: new Date() });
    // Wer unterschreibt, hört dasselbe wie bei jedem Zeitstempel, der nicht kam; das Protokoll weiß mehr.
    expect(refused).toMatchObject({ ok: false, error: { kind: "upstream_failed", code: "no_timestamp" } });
    expect(logged.at(-1)).toContain("does not fit");
  });

  it("tells a refused connection from an unknown name, without the address", async () => {
    const reasonFor = async (url: string) => {
      expect(await createTimestamp({ url, log })(Uint8Array.from([1]))).toBeNull();
      return logged.at(-1);
    };
    const closed = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = closed;
    await closed.stop(true);
    const refused = await reasonFor(`http://127.0.0.1:${port}/geheim`);
    expect(refused).toMatch(/ConnectionRefused|ECONNREFUSED/);
    expect(refused).not.toMatch(/geheim|127\.0\.0\.1/);
  });
});

const otherQuery = async () => {
  const { timestampQuery } = await import("@schreibzeug/pdf-sign/timestamp");
  return timestampQuery(Uint8Array.from([1, 2, 3])).der;
};
