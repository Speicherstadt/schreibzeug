import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  nodeSchema,
  type SignatureRequest,
  signatureEventSchema,
  signatureRequestSchema,
} from "@schreibzeug/files-api";
import { checkSignatures } from "@schreibzeug/pdf-sign";
import { eq } from "drizzle-orm";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectBlobs, usedBlobs } from "../src/blob-collection";
import { createBlobStore, sha256Of } from "../src/blobs";
import { nodes, signatureEvents, signatureRequests } from "../src/db/schema";
import { fail, failWith } from "../src/result";
import { signWithLink } from "../src/signing/flow";
import type { ServerSignature } from "../src/signing/server-signature";
import { makeServerSignature, startServer, type TestServer } from "./harness";

/** Was während des Signierens geschieht (Zeitstempeldienst: Sekunden), und was Protokoll und Bericht daraus machen. */
const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const SELF = "http://localhost";
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];
const person = (name: string, index = 0) => ({
  name,
  email: `p${index}@example.org`,
  fields: [{ page: 0, x: 0.05 + 0.08 * index, y: 0.8, width: 0.06, height: 0.05 }],
});

let server: TestServer;
let owner: string;
let real: ServerSignature;
/** Steht vor jedem Signieren; gibt es ein Ergebnis zurück, gilt das statt der Signatur. */
let hook: (reason: string) => unknown = () => undefined;
beforeAll(async () => {
  real = await makeServerSignature();
  server = await startServer({
    serverSignature: {
      rehearse: real.rehearse,
      sign: async (pdf, details) => {
        const refused = (await hook(details.reason)) as
          | Awaited<ReturnType<ServerSignature["sign"]>>
          | undefined;
        return refused ?? real.sign(pdf, details);
      },
    },
  });
  owner = await server.signUp("Olga");
});
afterAll(() => server?.stop());

const call = (path: string, cookie?: string, init: RequestInit = {}) =>
  server.app.request(path, {
    ...init,
    headers: {
      origin: SELF,
      ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
  });
const post = (body: unknown = {}): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const newRequest = async (name: string, signers: object[], pdf: Uint8Array = formular) => {
  const form = new FormData();
  form.append("file", new File([pdf as Uint8Array<ArrayBuffer>], name));
  const file = nodeSchema.parse(
    await (await call("/api/files", owner, { method: "POST", body: form })).json(),
  );
  const made = await call(
    `/api/files/${file.id}/signature-requests`,
    owner,
    post({ signers, days: 7, version: file.version }),
  );
  expect(made.status, await made.clone().text()).toBe(201);
  return signatureRequestSchema.parse(await made.json());
};
const link = (request: SignatureRequest, index: number) => `/api/sign/${request.signers[index]?.token}`;
const sign = (request: SignatureRequest, index: number, cookie?: string) =>
  call(`${link(request, index)}/sign`, cookie, post({ strokes: STROKES }));
const logOf = async (request: SignatureRequest) =>
  signatureEventSchema
    .array()
    .parse(await (await call(`/api/signature-requests/${request.id}/events`, owner)).json());
const row = (request: SignatureRequest) =>
  server.db.select().from(signatureRequests).where(eq(signatureRequests.id, request.id)).get();
const signedBefore = async () => {
  const made = await real.sign(formular, { reason: "Vorher", date: new Date() });
  if (!made.ok) throw new Error();
  return made.value;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Der Text des Berichts im fertigen PDF: /Contents der Stempel-Anmerkung auf der letzten Seite. */
const reportIn = async (request: SignatureRequest) => {
  const response = await call(`/api/files/${row(request)?.resultFileId}/content`, owner);
  const doc = await PDFDocument.load(await response.arrayBuffer());
  const annots = doc.getPages().at(-1)?.node.lookup(PDFName.of("Annots"), PDFArray);
  return (
    annots
      ?.lookup(0, PDFDict)
      .lookup(PDFName.of("Contents"), PDFHexString)
      .decodeText()
      .replace(/\s+/g, " ") ?? ""
  );
};

describe("the log while a signature is being made", () => {
  it("is oldest first, also when someone opens their link while another one's signature is on its way", async () => {
    const request = await newRequest("Reihenfolge.pdf", [person("Anna"), person("Bernd", 1)]);
    let once = true;
    hook = async () => {
      if (!once) return;
      once = false;
      await pause(20);
      await call(link(request, 1));
      await pause(20);
    };
    expect((await sign(request, 0)).status).toBe(200);
    hook = () => undefined;
    const log = await logOf(request);
    const times = log.map(({ at }) => Date.parse(at));
    expect(times, JSON.stringify(log, null, 1)).toEqual([...times].sort((a, b) => a - b));
  });

  it("is in the same order in the report when a link is opened while the strokes go into the PDF", async () => {
    const request = await newRequest("Striche.pdf", [person("Anna")]);
    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    const slow = {
      ...blobs,
      get: async (sha256: string) => {
        await pause(20);
        await call(link(request, 0));
        return blobs.get(sha256);
      },
    };
    const token = request.signers[0]?.token ?? "";
    const visitor = { ip: null, userId: null };
    const deps = { db: server.db, blobs: slow, serverSignature: real };
    const signed = await signWithLink(deps, token, { strokes: STROKES }, visitor, () => new Date());
    expect(signed).toEqual({ ok: true, value: { completed: true, mails: [] } });
    // Die Unterschrift trägt die Zeit, zu der sie begann; geöffnet wurde danach.
    expect((await logOf(request)).map(({ kind }) => kind)).toEqual(["created", "signed", "opened"]);
    const report = await reportIn(request);
    expect(report.indexOf("Link opened")).toBeGreaterThan(report.indexOf("/ Signed"));
  });

  it("holds nothing up to the last signature that the report lacks", async () => {
    const request = await newRequest("Vollständig.pdf", [person("Anna")]);
    await call(link(request, 0));
    hook = async () => {
      await pause(20);
      await call(link(request, 0), owner);
    };
    expect((await sign(request, 0)).status).toBe(200);
    hook = () => undefined;
    const log = await logOf(request);
    const upTo = log.slice(0, log.findIndex(({ kind }) => kind === "signed") + 1);
    expect((await reportIn(request)).match(/\d\d UTC/g)).toHaveLength(upTo.length);
  });
});

describe("what the report says of the last signature", () => {
  it("is its own time, and that it came from the requester's browser", async () => {
    const request = await newRequest("Vor Ort.pdf", [person("Anna")]);
    expect((await sign(request, 0, owner)).status).toBe(200);
    const signed = (await logOf(request)).find(({ kind }) => kind === "signed");
    expect(signed).toMatchObject({ byRequester: true });
    // „2026-12-31T10:00:00.123Z“ steht im Bericht als „2026-12-31 10:00:00 UTC“.
    const [day, time] = signed?.at.split(/[T.]/) ?? [];
    expect(await reportIn(request)).toContain(
      `${day} ${time} UTC Unterschrieben / Signed: Anna (im Browser der damals anfordernden Person / in the browser of the requester at the time)`,
    );
  });
});

describe("the frozen copy with the pages for the report", () => {
  it("shows the pages of the PDF as they were", async () => {
    const request = await newRequest("Kopie.pdf", [person("Anna")]);
    const copy = await (await call(`/api/signature-requests/${request.id}/content`, owner)).arrayBuffer();
    const pagesOf = async (pdf: Uint8Array | ArrayBuffer) =>
      (await PDFDocument.load(pdf)).getPages().map(({ node }) => node.toString());
    const [first, second, report, ...more] = await pagesOf(copy);
    expect([first, second]).toEqual(await pagesOf(formular));
    expect(report).toBeDefined();
    expect(more).toEqual([]);
  });
});

describe("the end of a request in the log", () => {
  const endings = [
    ["declined", (r: SignatureRequest) => call(`${link(r, 1)}/decline`, undefined, post())],
    [
      "cancelled",
      (r: SignatureRequest) => call(`/api/signature-requests/${r.id}`, owner, { method: "DELETE" }),
    ],
  ] as const;
  for (const [kind, end] of endings)
    it(`names the PDF as signed so far when it is ${kind}`, async () => {
      const request = await newRequest(`Ende ${kind}.pdf`, [person("Anna"), person("Bernd", 1)]);
      expect((await sign(request, 0)).status).toBe(200);
      const soFar = await (await call(`/api/signature-requests/${request.id}/content`, owner)).arrayBuffer();
      expect((await end(request)).status).toBe(200);
      expect((await logOf(request)).at(-1)).toMatchObject({ kind, sha256: sha256Of(new Uint8Array(soFar)) });
    });
});

describe("a link whose PDF is loaded without the page around it", () => {
  it("counts as opened", async () => {
    const request = await newRequest("Nur Inhalt.pdf", [person("Anna")]);
    expect((await call(`${link(request, 0)}/content`)).status).toBe(200);
    expect((await logOf(request)).map(({ kind, signerName }) => [kind, signerName])).toEqual([
      ["created", null],
      ["opened", "Anna"],
    ]);
  });
});

describe("the last signature", () => {
  it("leaves the request exactly as it was when the server cannot sign", async () => {
    const request = await newRequest("Kein Zertifikat.pdf", [person("Anna")]);
    const before = row(request);
    hook = () => fail("internal", "signing_certificate_expired");
    expect((await sign(request, 0)).status).toBe(500);
    hook = () => undefined;
    expect(row(request)).toEqual(before);
  });

  it("records nothing when only the separate report cannot be stamped, and works again afterwards", async () => {
    const request = await newRequest("Zweiter Stempel.pdf", [person("Anna")], await signedBefore());
    const before = row(request);
    const files = server.db.select().from(nodes).all().length;
    const reasons: string[] = [];
    hook = (reason) => {
      reasons.push(reason);
      return reason === "Prüfbericht"
        ? failWith("upstream_failed", { message: "kein Stempel", code: "no_timestamp" })
        : undefined;
    };
    const refused = await sign(request, 0);
    expect(refused.status).toBe(502);
    expect(await refused.json()).toMatchObject({ error: { code: "no_timestamp" } });
    expect(reasons).toEqual(["Nach der Unterschrift von Anna", "Prüfbericht"]);
    expect(row(request)).toEqual(before);
    expect(server.db.select().from(nodes).all()).toHaveLength(files);
    expect((await logOf(request)).map(({ kind }) => kind)).toEqual(["created"]);
    hook = () => undefined;
    expect(await (await sign(request, 0)).json()).toEqual({ completed: true });
    expect(row(request)?.reportFileId).toBeTruthy();
  });

  for (const [what, act, status] of [
    [
      "cancelled",
      (r: SignatureRequest) => call(`/api/signature-requests/${r.id}`, owner, { method: "DELETE" }),
      "cancelled",
    ],
    [
      "trashed",
      (r: SignatureRequest) => call(`/api/nodes/${r.fileId}/trash`, owner, { method: "POST" }),
      "open",
    ],
    ["declined", (r: SignatureRequest) => call(`${link(r, 0)}/decline`, undefined, post()), "declined"],
  ] as const)
    it(`leaves no file and no event when the request is ${what} while the report is stamped`, async () => {
      const request = await newRequest(`Weg ${what}.pdf`, [person("Anna")], await signedBefore());
      const files = server.db.select().from(nodes).all().length;
      hook = async (reason) => void (reason === "Prüfbericht" && (await act(request)));
      expect((await sign(request, 0)).status).toBe(404);
      hook = () => undefined;
      expect(row(request)).toMatchObject({ status, resultFileId: null, reportFileId: null });
      expect(server.db.select().from(nodes).all()).toHaveLength(files);
      const kinds = server.db
        .select()
        .from(signatureEvents)
        .where(eq(signatureEvents.requestId, request.id))
        .all();
      expect(kinds.map(({ kind }) => kind)).toEqual(what === "trashed" ? ["created"] : ["created", what]);
    });

  it("leaves nothing when the file is deleted for good meanwhile", async () => {
    const request = await newRequest("Gelöscht.pdf", [person("Anna")]);
    hook = async () => {
      await call(`/api/nodes/${request.fileId}/trash`, owner, { method: "POST" });
      expect((await call(`/api/nodes/${request.fileId}`, owner, { method: "DELETE" })).ok).toBe(true);
    };
    expect((await sign(request, 0)).status).toBe(404);
    hook = () => undefined;
    expect(
      server.db.select().from(signatureEvents).where(eq(signatureEvents.requestId, request.id)).all(),
    ).toEqual([]);
  });

  for (const before of [false, true])
    for (const people of [2, 3, 4, 6])
      it(`completes once with one report, ${people} last at the same time, ${before ? "signed before" : "not signed before"}`, async () => {
        const signers = Array.from({ length: people }, (_, index) => person(`Person ${index}`, index));
        const request = await newRequest(
          `Zugleich ${people} ${before}.pdf`,
          signers,
          before ? await signedBefore() : formular,
        );
        const answers = await Promise.all(signers.map((_, index) => sign(request, index)));
        const statuses = answers.map(({ status }) => status);
        for (const [index, status] of statuses.entries())
          if (status !== 200) expect((await sign(request, index)).status).toBe(200);
        const done = row(request);
        expect(done?.status).toBe("completed");
        expect(Boolean(done?.reportFileId)).toBe(before);
        const pdf = new Uint8Array(
          await (await call(`/api/files/${done?.resultFileId}/content`, owner)).arrayBuffer(),
        );
        expect((await checkSignatures(pdf)).filter(({ intact }) => intact)).toHaveLength(
          people + (before ? 1 : 0),
        );
        expect(new TextDecoder("latin1").decode(pdf).match(/\/Subtype \/Stamp/g) ?? []).toHaveLength(
          before ? 0 : 1 + (people > 2 ? 1 : 0),
        );
        const log = await logOf(request);
        expect(log.filter(({ kind }) => kind === "signed")).toHaveLength(people);
        const sums = log.map(({ sha256 }) => sha256);
        expect(new Set(sums).size).toBe(before ? people : people + 1);
      });
});

describe("the collection of unused blobs", () => {
  it("takes what lost attempts left, and nothing an open or finished request needs", async () => {
    const signers = [person("Anna"), person("Bernd", 1)];
    const request = await newRequest("Sammlung.pdf", signers, await signedBefore());
    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    const later = () => new Date(Date.now() + 2 * 60 * 60 * 1000);
    await collectBlobs(server.db, blobs, later());
    // Zugleich: Der erste Versuch der zweiten Person geht verloren, sein PDF bleibt liegen.
    expect((await Promise.all([sign(request, 0), sign(request, 1)])).map(({ status }) => status)).toEqual([
      200, 200,
    ]);
    expect((await collectBlobs(server.db, blobs, later())).blobsRemoved).toBeGreaterThan(0);
    const done = row(request);
    for (const id of [done?.resultFileId, done?.reportFileId])
      expect((await call(`/api/files/${id}/content`, owner)).status).toBe(200);
    expect(await blobs.list()).toHaveLength(usedBlobs(server.db).size);
  });
});
