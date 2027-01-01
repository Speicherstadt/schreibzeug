import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type FileNode,
  nodeSchema,
  type SignatureRequest,
  signatureRequestSchema,
  signingSchema,
} from "@schreibzeug/files-api";
import { eq } from "drizzle-orm";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFNumber } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { collectBlobs } from "../src/blob-collection";
import { createBlobStore } from "../src/blobs";
import { signatureRequests } from "../src/db/schema";
import { startServer, type TestServer } from "./harness";

/**
 * Unterschriften anfordern: Die Person, der das PDF gehört, legt den Vorgang an; Personen ohne Konto
 * unterschreiben mit ihrem Link nur ihre Felder. Jeder Test hier prüft auch, wer was nicht darf.
 */

const formular = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
const SELF = "http://localhost";

let server: TestServer;
let owner: string;
let stranger: string;
beforeAll(async () => {
  server = await startServer();
  owner = await server.signUp("Olga");
  stranger = await server.signUp("Fremd");
});
afterAll(() => server?.stop());

type Headers = Record<string, string>;
const call = (path: string, headers: Headers = {}, init: RequestInit = {}) =>
  server.app.request(path, { ...init, headers: { ...headers, ...(init.headers as Headers) } });
const asUser = (cookie: string): Headers => ({ cookie, origin: SELF });
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const upload = async (name: string, bytes: Uint8Array = formular, cookie = owner): Promise<FileNode> => {
  const form = new FormData();
  form.append("file", new File([bytes as Uint8Array<ArrayBuffer>], name));
  const response = await call("/api/files", asUser(cookie), { method: "POST", body: form });
  return nodeSchema.parse(await response.json());
};

/** Anna unterschreibt auf Seite 1 unten rechts, Bernd zweimal auf Seite 2. */
const SIGNERS = [
  {
    name: "Anna Berger",
    email: "Anna@Example.org",
    fields: [{ page: 0, x: 0.55, y: 0.8, width: 0.35, height: 0.08 }],
  },
  {
    name: "Bernd Krause",
    email: "bernd@example.org",
    fields: [
      { page: 1, x: 0.1, y: 0.8, width: 0.3, height: 0.08 },
      { page: 1, x: 0.6, y: 0.8, width: 0.3, height: 0.08 },
    ],
  },
];

const requestFor = (file: FileNode, body: object = {}, cookie = owner) =>
  call(
    `/api/files/${file.id}/signature-requests`,
    asUser(cookie),
    json("POST", { signers: SIGNERS, days: 7, version: file.version, ...body }),
  );

const newRequest = async (name: string): Promise<{ file: FileNode; request: SignatureRequest }> => {
  const file = await upload(name);
  const response = await requestFor(file);
  expect(response.status).toBe(201);
  return { file, request: signatureRequestSchema.parse(await response.json()) };
};

const tokenOf = (request: SignatureRequest, index: number) => {
  const token = request.signers[index]?.token;
  if (!token) throw new Error("Keine Person an dieser Stelle.");
  return token;
};

/** Gezeichnet: ein waagerechter Strich. */
const STROKES = [
  [
    { x: 10, y: 40 },
    { x: 200, y: 40 },
  ],
];
const sign = (token: string, headers: Headers = { origin: SELF }, strokes: unknown = STROKES) =>
  call(`/api/sign/${token}/sign`, headers, json("POST", { strokes }));
const decline = (token: string, reason?: string) =>
  call(`/api/sign/${token}/decline`, { origin: SELF }, json("POST", reason ? { reason } : {}));

const listOf = async (file: FileNode, cookie = owner) =>
  z
    .array(signatureRequestSchema)
    .parse(await (await call(`/api/files/${file.id}/signature-requests`, asUser(cookie))).json());

/** Die Ink-Anmerkungen je Seite eines PDFs, mit ihren Rechtecken. */
const inksOf = async (pdf: Uint8Array) => {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map((page) =>
    (page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
      .map((ref) => doc.context.lookup(ref, PDFDict))
      .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Ink"))
      .map((annot) =>
        annot
          .lookup(PDFName.of("Rect"), PDFArray)
          .asArray()
          .map((n) => (n as PDFNumber).asNumber()),
      ),
  );
};

/** Die eingefrorene Kopie, wie sie beim Anlegen entstand: das PDF unverändert, dahinter nur die Seite des Berichts. */
const expectUntouched = async (copy: Uint8Array) => {
  expect(copy.subarray(0, formular.length)).toEqual(formular);
  expect((await inksOf(copy)).map((page) => page.length)).toEqual([0, 0, 0]);
};

const guestContent = async (token: string) =>
  new Uint8Array(await (await call(`/api/sign/${token}/content`)).arrayBuffer());
const requestContent = async (request: SignatureRequest) =>
  new Uint8Array(
    await (await call(`/api/signature-requests/${request.id}/content`, asUser(owner))).arrayBuffer(),
  );

describe("requesting signatures on a PDF", () => {
  it("freezes the saved version and gives every person a link of their own", async () => {
    const { file, request } = await newRequest("Vertrag.pdf");
    expect(request).toMatchObject({ fileId: file.id, version: 1, status: "open", resultFileId: null });
    expect(request.signers).toMatchObject([
      {
        name: "Anna Berger",
        email: "anna@example.org",
        status: "pending",
        signedAt: null,
        fields: SIGNERS[0]?.fields,
      },
      { name: "Bernd Krause", status: "pending", fields: SIGNERS[1]?.fields },
    ]);
    expect(tokenOf(request, 0).length).toBeGreaterThanOrEqual(32);
    expect(tokenOf(request, 0)).not.toBe(tokenOf(request, 1));
    expect(Date.parse(request.expiresAt) - Date.parse(request.createdAt)).toBe(7 * 24 * 60 * 60 * 1000);
    expect(await listOf(file)).toEqual([request]);
    await expectUntouched(await requestContent(request));
  });

  it("needs no address of a person, for example of one who signs on the spot (#106)", async () => {
    const [anna, bernd] = SIGNERS;
    const { email: _, ...withoutEmail } = { ...anna };
    const file = await upload("Lieferschein.pdf");
    const response = await requestFor(file, { signers: [withoutEmail, { ...bernd, email: "" }] });
    expect(response.status).toBe(201);
    const request = signatureRequestSchema.parse(await response.json());
    // Leer, nicht null: Ein Client von vorher liest die Liste mit `z.string()`.
    expect(request.signers.map(({ name, email }) => [name, email])).toEqual([
      ["Anna Berger", ""],
      ["Bernd Krause", ""],
    ]);
    expect(await listOf(file)).toEqual([request]);

    const token = tokenOf(request, 0);
    expect(signingSchema.parse(await (await call(`/api/sign/${token}`)).json())).toMatchObject({
      signerName: "Anna Berger",
      hasEmail: false,
    });
    expect((await sign(token)).status).toBe(200);
    expect(await (await sign(tokenOf(request, 1))).json()).toEqual({ completed: true });
  });

  it("still refuses an address that is none, and says so", async () => {
    const file = await upload("Adresse.pdf");
    for (const email of ["anna@", " ", null, `${"a".repeat(250)}@example.org`]) {
      const response = await requestFor(file, { signers: [{ ...SIGNERS[0], email }] });
      expect(response.status, String(email)).toBe(400);
      expect(JSON.stringify(await response.json())).toContain("Das ist keine gültige E-Mail-Adresse.");
    }
    expect(await listOf(file)).toEqual([]);
  });

  it("is only for the owner of the file: others learn nothing, shares are not enough", async () => {
    const file = await upload("Nur meins.pdf");
    const editor = await server.signUp("Edith");
    await call(
      `/api/nodes/${file.id}/shares`,
      asUser(owner),
      json("PUT", { email: "edith@example.org", role: "edit" }),
    );
    expect((await requestFor(file, {}, stranger)).status).toBe(404);
    expect((await requestFor(file, {}, editor)).status).toBe(403);
    expect(
      (
        await call(
          `/api/files/${file.id}/signature-requests`,
          {},
          json("POST", { signers: SIGNERS, version: 1 }),
        )
      ).status,
    ).toBe(401);

    // Der Vorgang auf der freigegebenen Datei: Wer sie bearbeiten oder ansehen darf, bekommt weder die
    // Liste mit den Links noch das PDF des Vorgangs, noch bricht er ihn ab.
    const viewer = await server.signUp("Vera");
    await call(
      `/api/nodes/${file.id}/shares`,
      asUser(owner),
      json("PUT", { email: "vera@example.org", role: "view" }),
    );
    const created = await requestFor(file);
    expect(created.status).toBe(201);
    const request = signatureRequestSchema.parse(await created.json());
    for (const [cookie, listed] of [
      [stranger, 404],
      [editor, 403],
      [viewer, 403],
    ] as const) {
      const list = await call(`/api/files/${file.id}/signature-requests`, asUser(cookie));
      expect(list.status).toBe(listed);
      expect(await list.text()).not.toContain(tokenOf(request, 0));
      expect((await call(`/api/signature-requests/${request.id}/content`, asUser(cookie))).status).toBe(404);
      expect(
        (await call(`/api/signature-requests/${request.id}`, asUser(cookie), { method: "DELETE" })).status,
      ).toBe(404);
    }
    expect((await listOf(file))[0]?.status).toBe("open");
    expect((await call(`/api/signature-requests/${request.id}/content`)).status).toBe(401);
    expect((await listOf(await upload("Leer.pdf"))).length).toBe(0);
  });

  it("keeps the links from a token that may only read", async () => {
    const { request } = await newRequest("Lesen.pdf");
    const created = await call(
      "/api/tokens",
      asUser(owner),
      json("POST", { name: "Nur lesen", scope: "read" }),
    );
    const { token } = z.object({ token: z.string() }).parse(await created.json());
    const listed = await call(`/api/files/${request.fileId}/signature-requests`, {
      authorization: `Bearer ${token}`,
    });
    expect(listed.status).toBe(403);
  });

  it("refuses what no one could complete: not a PDF, an older version, a field off the page", async () => {
    const docx = await upload("Brief.docx", new Uint8Array([1, 2, 3]));
    expect((await requestFor(docx)).status).toBe(400);

    const file = await upload("Geändert.pdf");
    await call(`/api/files/${file.id}/content`, asUser(owner), {
      method: "PUT",
      body: formular as Uint8Array<ArrayBuffer>,
    });
    expect((await requestFor(file)).status).toBe(409);

    const offPage = await requestFor(await upload("Seite drei.pdf"), {
      signers: [
        {
          name: "Anna",
          email: "anna@example.org",
          fields: [{ page: 2, x: 0, y: 0, width: 0.1, height: 0.1 }],
        },
      ],
    });
    expect(offPage.status).toBe(400);
    expect(await offPage.json()).toMatchObject({
      error: { code: "page_missing", message: "Ein Feld liegt auf einer Seite, die das PDF nicht hat." },
    });

    const tooMany = Array.from({ length: 11 }, (_, index) => ({
      ...SIGNERS[0],
      email: `p${index}@example.org`,
    }));
    expect((await requestFor(await upload("Viele.pdf"), { signers: tooMany })).status).toBe(400);
    expect((await requestFor(await upload("Lang.pdf"), { days: 365 })).status).toBe(400);
  });
});

describe("signing with a link, without an account", () => {
  it("shows the person only this PDF, their own fields and who asked, without a session", async () => {
    const { request } = await newRequest("Angebot.pdf");
    const info = await call(`/api/sign/${tokenOf(request, 1)}`);
    expect(info.status).toBe(200);
    const body = await info.json();
    expect(signingSchema.strict().parse(body)).toEqual({
      fileName: "Angebot.pdf",
      requesterName: "Olga",
      signerName: "Bernd Krause",
      expiresAt: request.expiresAt,
      fields: SIGNERS[1]?.fields,
      waitingFor: 0,
      hasEmail: true,
      mailed: false,
      logsIp: false,
    });
    expect(JSON.stringify(body)).not.toMatch(/anna|example\.org|token/i);
    const content = await call(`/api/sign/${tokenOf(request, 1)}/content`);
    expect(content.headers.get("content-type")).toBe("application/pdf");
    expect(content.headers.get("x-content-type-options")).toBe("nosniff");
    expect(content.headers.get("cache-control")).toBe("no-store");
    await expectUntouched(new Uint8Array(await content.arrayBuffer()));
  });

  it("puts the signature only into the person's fields, and the link holds no longer", async () => {
    const { request } = await newRequest("Nur Bernd.pdf");
    const bernd = tokenOf(request, 1);
    const signed = await sign(bernd);
    expect(signed.status).toBe(200);
    expect(await signed.json()).toEqual({ completed: false });

    const pdf = await requestContent(request);
    expect(pdf.subarray(0, formular.length)).toEqual(formular);
    // A4: Bernds Felder auf Seite 2, x 0,1…0,4 und 0,6…0,9 von 595 pt, y 842 · (1 − 0,88)…842 · 0,2.
    const [page1, page2] = await inksOf(pdf);
    expect(page1).toEqual([]);
    expect(page2).toEqual([
      [59.5, 101.04, 238, 168.4],
      [357, 101.04, 535.5, 168.4],
    ]);

    for (const response of [
      await call(`/api/sign/${bernd}`),
      await call(`/api/sign/${bernd}/content`),
      await sign(bernd),
      await decline(bernd),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: {
          kind: "not_found",
          code: "signing_link_invalid",
          message: "Dieser Link zum Unterschreiben gilt nicht (mehr).",
        },
      });
    }
    expect((await call(`/api/sign/${tokenOf(request, 0)}`)).status).toBe(200);
    const [shown] = await listOf({ id: request.fileId } as FileNode);
    expect(shown?.signers.map((signer) => signer.status)).toEqual(["pending", "signed"]);
    expect(shown?.signers[1]?.signedAt).not.toBeNull();
  });

  it("ends with the signed PDF as a new file beside the original once everyone has signed", async () => {
    const { file, request } = await newRequest("Kaufvertrag.pdf");
    expect(await (await sign(tokenOf(request, 0))).json()).toEqual({ completed: false });
    expect(await (await sign(tokenOf(request, 1))).json()).toEqual({ completed: true });

    const [done] = await listOf(file);
    expect(done).toMatchObject({ status: "completed" });
    const result = nodeSchema.parse(
      await (await call(`/api/nodes/${done?.resultFileId}`, asUser(owner))).json(),
    );
    expect(result).toMatchObject({
      name: "Kaufvertrag (unterschrieben).pdf",
      parentId: file.parentId,
      role: "owner",
    });
    const bytes = new Uint8Array(
      await (await call(`/api/files/${result.id}/content`, asUser(owner))).arrayBuffer(),
    );
    expect(bytes).toEqual(await requestContent(request));
    expect((await inksOf(bytes)).map((page) => page.length)).toEqual([1, 2, 0]);
    // Das Original bleibt, wie es war.
    expect(
      new Uint8Array(await (await call(`/api/files/${file.id}/content`, asUser(owner))).arrayBuffer()),
    ).toEqual(formular);
  });

  it("works on its own copy: a change to the file after the request does not reach it", async () => {
    const { file, request } = await newRequest("Eingefroren.pdf");
    const changed = await PDFDocument.load(formular);
    // Zwei Seiten: Mit einer hätte sie so viele wie die eingefrorene Kopie mit der Seite des Berichts.
    changed.addPage();
    changed.addPage();
    await call(`/api/files/${file.id}/content`, asUser(owner), {
      method: "PUT",
      body: (await changed.save()) as Uint8Array<ArrayBuffer>,
    });
    await expectUntouched(await guestContent(tokenOf(request, 0)));
    await sign(tokenOf(request, 0));
    expect((await PDFDocument.load(await requestContent(request))).getPageCount()).toBe(3);
  });

  it("takes two people signing at the same time, one after the other", async () => {
    const { request } = await newRequest("Zugleich.pdf");
    const answers = await Promise.all([sign(tokenOf(request, 0)), sign(tokenOf(request, 1))]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect((await inksOf(await requestContent(request))).map((page) => page.length)).toEqual([1, 2, 0]);
  });

  it("refuses a request from a page that is not this server's, and changes nothing", async () => {
    const { request } = await newRequest("Fremde Seite.pdf");
    const token = tokenOf(request, 0);
    // Ohne Origin, Sec-Fetch-Site und Referer kommt die Anfrage von keiner Seite im Browser; wer so
    // fragt, hat den Link selbst und gilt wie die Person (auth/origin.ts).
    expect((await sign(token, { origin: "https://evil.example" })).status).toBe(403);
    expect((await sign(token, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(
      (await call(`/api/sign/${token}/decline`, { origin: "https://evil.example" }, json("POST", {}))).status,
    ).toBe(403);
    expect((await call(`/api/sign/${token}`)).status).toBe(200);
    await expectUntouched(await requestContent(request));
  });

  it("refuses an empty drawing and one too large", async () => {
    const { request } = await newRequest("Leer gezeichnet.pdf");
    const token = tokenOf(request, 0);
    expect((await sign(token, { origin: SELF }, [])).status).toBe(400);
    expect((await sign(token, { origin: SELF }, [[]])).status).toBe(400);
    expect((await sign(token, { origin: SELF }, [[{ x: 1, y: "a" }]])).status).toBe(400);
    const many = Array.from({ length: 201 }, () => [{ x: 1, y: 1 }]);
    expect((await sign(token, { origin: SELF }, many)).status).toBe(400);
    const points = [Array.from({ length: 20_001 }, (_, x) => ({ x, y: 1 }))];
    expect([400, 413]).toContain((await sign(token, { origin: SELF }, points)).status);
    expect((await call(`/api/sign/${token}`)).status).toBe(200);
  });

  it("knows no token it did not make", async () => {
    expect((await call("/api/sign/erfunden")).status).toBe(404);
    expect((await sign("erfunden")).status).toBe(404);
    expect((await call(`/api/sign/${"x".repeat(101)}`)).status).toBe(400);
  });
});

describe("the end of a request", () => {
  it("expires: no link holds after the deadline, and the owner sees it", async () => {
    const { file, request } = await newRequest("Abgelaufen.pdf");
    server.db
      .update(signatureRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(signatureRequests.id, request.id))
      .run();
    expect((await call(`/api/sign/${tokenOf(request, 0)}`)).status).toBe(404);
    expect((await sign(tokenOf(request, 0))).status).toBe(404);
    expect((await listOf(file))[0]?.status).toBe("expired");
  });

  it("ends when someone declines: no other link holds", async () => {
    const { file, request } = await newRequest("Abgelehnt.pdf");
    const declined = await decline(tokenOf(request, 0), "Der Preis stimmt nicht.");
    expect(declined.status).toBe(200);
    expect((await call(`/api/sign/${tokenOf(request, 1)}`)).status).toBe(404);
    expect((await sign(tokenOf(request, 1))).status).toBe(404);
    expect((await listOf(file))[0]).toMatchObject({
      status: "declined",
      signers: [{ status: "declined" }, { status: "pending" }],
    });
  });

  it("can be cancelled by the owner, and then no link holds", async () => {
    const { request } = await newRequest("Abgebrochen.pdf");
    const cancelled = await call(`/api/signature-requests/${request.id}`, asUser(owner), {
      method: "DELETE",
    });
    expect(signatureRequestSchema.parse(await cancelled.json()).status).toBe("cancelled");
    expect((await call(`/api/sign/${tokenOf(request, 0)}`)).status).toBe(404);
    // Ein beendeter Vorgang bleibt beendet.
    await sign(tokenOf(request, 1));
    const again = await call(`/api/signature-requests/${request.id}`, asUser(owner), { method: "DELETE" });
    expect(signatureRequestSchema.parse(await again.json()).status).toBe("cancelled");
  });

  it("holds no link while the file is in the trash", async () => {
    const { file, request } = await newRequest("Papierkorb.pdf");
    await call(`/api/nodes/${file.id}/trash`, asUser(owner), { method: "POST" });
    expect((await call(`/api/sign/${tokenOf(request, 0)}`)).status).toBe(404);
    expect((await sign(tokenOf(request, 0))).status).toBe(404);
  });

  it("keeps its PDF when old blobs are collected", async () => {
    const { request } = await newRequest("Aufräumen.pdf");
    await sign(tokenOf(request, 0));
    const before = await requestContent(request);
    const blobs = createBlobStore(join(server.dataDir, "blobs"));
    await collectBlobs(server.db, blobs, new Date(Date.now() + 24 * 60 * 60 * 1000));
    expect(await requestContent(request)).toEqual(before);
  });
});

describe("how often a link may be used", () => {
  it("answers 429 after ten attempts to sign with one link in a minute", async () => {
    const { request } = await newRequest("Oft.pdf");
    const token = tokenOf(request, 0);
    for (let attempt = 0; attempt < 10; attempt++) {
      expect((await sign(token, { origin: SELF }, [])).status).toBe(400);
    }
    const throttled = await sign(token, { origin: SELF }, []);
    expect(throttled.status).toBe(429);
    expect(await throttled.json()).toMatchObject({ error: { kind: "too_many_requests" } });
    expect(throttled.headers.get("retry-after")).toMatch(/^\d+$/);
    // Ein anderer Link desselben Vorgangs zählt für sich.
    expect((await sign(tokenOf(request, 1), { origin: SELF }, [])).status).toBe(400);
  });

  it("answers 429 after 120 requests from one address in a minute, links of any kind", async () => {
    const address = { "x-schreibzeug-client-ip": "203.0.113.7" };
    for (let attempt = 0; attempt < 120; attempt++) {
      expect((await call(`/api/sign/geraten-${attempt}`, address)).status).toBe(404);
    }
    expect((await call("/api/sign/geraten-121", address)).status).toBe(429);
    expect((await call("/api/sign/geraten-121", { "x-schreibzeug-client-ip": "203.0.113.8" })).status).toBe(
      404,
    );
  });
});
