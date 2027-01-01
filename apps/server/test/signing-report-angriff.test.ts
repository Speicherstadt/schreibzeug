import { execFileSync } from "node:child_process";
import {
  type FileNode,
  nodeSchema,
  type SignatureEvent,
  type SignatureRequest,
  signatureEventSchema,
  signatureRequestSchema,
} from "@schreibzeug/files-api";
import { formular, hasPoppler, tempFile } from "@schreibzeug/pdf-sign/testing/pdfs";
import { eq } from "drizzle-orm";
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteAccount } from "../src/accounts/delete";
import { user } from "../src/db/schema";
import { separateReport } from "../src/signing/report";
import { startServer, type TestServer } from "./harness";

/** Angriffe auf Protokoll und Prüfbericht eines Vorgangs, aus der Sicherheitsprüfung zu #721. */

const SELF = "http://localhost";
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];
const anna = {
  name: "Anna Berger",
  email: "anna@example.org",
  fields: [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }],
};

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server?.stop());

type Person = Record<string, string>;
const call = (path: string, headers: Person, init: RequestInit = {}) =>
  server.app.request(path, {
    ...init,
    headers: {
      origin: SELF,
      ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
      ...headers,
    },
  });
const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

let people = 0;
const signUp = async (name: string): Promise<Person> => {
  people += 1;
  return { cookie: await server.signUp(name, `person${people}@example.org`) };
};
const upload = async (owner: Person, name: string, parentId?: string): Promise<FileNode> => {
  const form = new FormData();
  if (parentId) form.append("parentId", parentId);
  form.append("file", new File([formular as Uint8Array<ArrayBuffer>], name));
  return nodeSchema.parse(await (await call("/api/files", owner, { method: "POST", body: form })).json());
};
const newRequest = async (owner: Person, file: FileNode, signers: object[] = [anna]) => {
  const response = await call(
    `/api/files/${file.id}/signature-requests`,
    owner,
    send("POST", { signers, days: 7, version: file.version }),
  );
  expect(response.status, await response.clone().text()).toBe(201);
  return signatureRequestSchema.parse(await response.json());
};
const sign = async (request: SignatureRequest, index = 0, headers: Person = {}) => {
  const path = `/api/sign/${request.signers[index]?.token}/sign`;
  const response = await call(path, headers, send("POST", { strokes: STROKES }));
  expect(response.status, await response.clone().text()).toBe(200);
};
const logOf = async (owner: Person, request: SignatureRequest): Promise<SignatureEvent[]> =>
  signatureEventSchema
    .array()
    .parse(await (await call(`/api/signature-requests/${request.id}/events`, owner)).json());
const signedPdf = async (owner: Person, request: SignatureRequest) => {
  const listed = signatureRequestSchema
    .array()
    .parse(await (await call(`/api/files/${request.fileId}/signature-requests`, owner)).json());
  const id = listed.find((one) => one.id === request.id)?.resultFileId;
  return new Uint8Array(await (await call(`/api/files/${id}/content`, owner)).arrayBuffer());
};

/** Die Zeilen des Berichts, wie ein Screenreader sie vorliest (/Contents der Anmerkungen). */
const spokenLines = async (pdf: Uint8Array): Promise<string[]> => {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().flatMap((page) =>
    (page.node.Annots()?.asArray() ?? []).flatMap((ref) => {
      const contents = doc.context.lookup(ref, PDFDict).lookup(PDFName.of("Contents"));
      return contents instanceof PDFHexString ? contents.decodeText().split("\n") : [];
    }),
  );
};
/** Die Zeilen, wie jemand sie sieht, mit ihrem Abstand vom linken Rand in Punkten. */
const shownLines = (pdf: Uint8Array) =>
  Array.from(
    execFileSync("pdftotext", ["-bbox-layout", tempFile(pdf, "bericht.pdf"), "-"], {
      encoding: "utf8",
    }).matchAll(/<line xMin="([\d.]+)"[^>]*>([\s\S]*?)<\/line>/g),
    ([, x, words]) => ({
      x: Math.round(Number(x)),
      text: Array.from((words ?? "").matchAll(/<word[^>]*>([^<]*)</g), ([, word]) => word).join(" "),
    }),
  );

/** Was ein Name vortäuschen könnte: die Zeit und die Zeile eines Ereignisses. */
const FAKE_TIME = "2024-01-02 09:00:00 UTC";
const FAKE_EVENT = "Unterschrieben / Signed: Bernd Krause";

/** Im Bericht darf nur als Ereignis dastehen, was im Protokoll steht. */
const expectOnlyLogged = async (pdf: Uint8Array, log: SignatureEvent[]) => {
  const times = log.map(({ at }) => `${at.slice(0, 19).replace("T", " ")} UTC`);
  const spoken = await spokenLines(pdf);
  expect(spoken.filter((line) => /^\d{4}-\d\d-\d\d \d\d.\d\d.\d\d UTC/.test(line))).toEqual(times);
  expect(spoken.filter((line) => /^Unterschrieben . Signed/.test(line))).toHaveLength(
    log.filter(({ kind }) => kind === "signed").length,
  );
  if (!hasPoppler("pdfsig")) return;
  // Am linken Rand (56 pt), wo die Zeiten der Ereignisse stehen.
  const atMargin = shownLines(pdf).filter(({ x, text }) => x <= 58 && /^\d{4}-\d\d-\d\d /.test(text));
  expect(atMargin.map(({ text }) => text.slice(0, 23))).toEqual(times);
  // Und in der Spalte daneben (176 pt), wo steht, was geschah.
  const inColumn = shownLines(pdf).filter(({ x, text }) => x <= 178 && /^Unterschrieben . Signed/.test(text));
  expect(inColumn).toHaveLength(log.filter(({ kind }) => kind === "signed").length);
};

describe("a name that looks like an event", () => {
  it("in the requester's name does not add one to the report", async () => {
    const owner = await signUp(`Olga${" ".repeat(170)}${FAKE_TIME}        ${FAKE_EVENT}`);
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    await sign(request);
    const pdf = await signedPdf(owner, request);
    await expectOnlyLogged(pdf, await logOf(owner, request));
  });

  it("in the requester's name does not add one without padding either", async () => {
    const filler =
      "Olga Muster, Leiterin Einkauf der Muster und Partner Gesellschaft in Hamburg, Speicherstadt, Am Sandtorkai";
    const owner = await signUp(`${filler} ${FAKE_TIME} ${FAKE_EVENT}`);
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    await sign(request);
    await expectOnlyLogged(await signedPdf(owner, request), await logOf(owner, request));
  });

  it("in the file name, set by someone who may only edit the folder, does not add one", async () => {
    const owner = await signUp("Olga");
    const made = await call("/api/folders", owner, send("POST", { name: "Geteilt", parentId: null }));
    const folder = nodeSchema.parse(await made.json());
    const file = await upload(owner, "Vertrag.pdf", folder.id);
    const editor = await signUp("Emil");
    const shared = await call(
      `/api/nodes/${folder.id}/shares`,
      owner,
      send("PUT", { email: `person${people}@example.org`, role: "edit" }),
    );
    expect(shared.status, await shared.clone().text()).toBeLessThan(300);
    const request = await newRequest(owner, file);
    // „:“ und „/“ sind in Dateinamen verboten, U+A789 und U+2215 sehen genauso aus.
    const name = `Vertrag${" ".repeat(160)}${FAKE_TIME}   ${FAKE_EVENT}.pdf`
      .replace(/:/g, "\uA789")
      .replace(/\//g, "\u2215");
    const renamed = await call(`/api/nodes/${file.id}`, editor, send("PATCH", { name }));
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    await sign(request);
    const pdf = await signedPdf(owner, request);
    await expectOnlyLogged(pdf, await logOf(owner, request));
  });

  it("in the name of someone who signs does not add one", async () => {
    const owner = await signUp("Olga");
    const name = `Anna\u2003${"\u2003".repeat(23)} ${FAKE_EVENT}`;
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"), [{ ...anna, name }]);
    await sign(request);
    const pdf = await signedPdf(owner, request);
    await expectOnlyLogged(pdf, await logOf(owner, request));
  });
});

describe("a requester with an endless name", () => {
  it("does not hold up the server for everyone", async () => {
    // So viel nimmt die Anmeldung an (limits.ts AUTH_BODY_BYTES); U+0308 hat keine Breite.
    const owner = await signUp(`${"W".repeat(60)}${"\u0308".repeat(32_000)}`);
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    const longest = { gap: 0, last: performance.now() };
    const beat = setInterval(() => {
      longest.gap = Math.max(longest.gap, performance.now() - longest.last);
      longest.last = performance.now();
    }, 5);
    await sign(request);
    await new Promise((resolve) => setTimeout(resolve, 20));
    clearInterval(beat);
    expect(longest.gap).toBeLessThan(2000);
  }, 180_000);
});

describe("a page of another site that knows a link", () => {
  it("does not make a visitor's browser open it for the log", async () => {
    const owner = await signUp("Olga");
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    // <img src="https://server/api/sign/…"> auf einer fremden Seite oder in einer Mail; die Köpfe setzt der Browser.
    const embedded = {
      origin: "",
      referer: "https://fremd.example/",
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "no-cors",
      "sec-fetch-dest": "image",
      "x-schreibzeug-client-ip": "198.51.100.7",
    };
    for (const path of ["", "/content"])
      await call(`/api/sign/${request.signers[0]?.token}${path}`, embedded);
    expect((await logOf(owner, request)).map(({ kind }) => kind)).toEqual(["created"]);
    // Die Seite dieses Servers zählt weiter.
    await call(`/api/sign/${request.signers[0]?.token}`, { "sec-fetch-site": "same-origin" });
    expect((await logOf(owner, request)).map(({ kind }) => kind)).toEqual(["created", "opened"]);
  });
});

describe("a request that went to another account", () => {
  it("does not say that the new owner's browser opened a link", async () => {
    const admin = server.db.select().from(user).all()[0];
    const former = await signUp("Frida Frueher");
    const formerId = server.db
      .select()
      .from(user)
      .where(eq(user.email, `person${people}@example.org`))
      .get()?.id;
    const next = await signUp("Nora Neu");
    const nextId = server.db
      .select()
      .from(user)
      .where(eq(user.email, `person${people}@example.org`))
      .get()?.id;
    const request = await newRequest(former, await upload(former, "Vertrag.pdf"));
    await call(`/api/sign/${request.signers[0]?.token}`, former);
    const deleted = deleteAccount(server.db, {
      actor: admin?.id ?? "",
      target: formerId ?? "",
      files: { action: "transfer", to: nextId ?? "" },
      folderName: (person: string) => person,
    } as Parameters<typeof deleteAccount>[1]);
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    await sign(request);
    const text = (await spokenLines(await signedPdf(next, request))).join("\n");
    expect(text).toContain("Nora Neu");
    expect(text).not.toContain("im Browser der anfordernden Person");
  });
});

describe("what the first fixes left open", () => {
  it("a requester's name that starts like an event does not add one", async () => {
    const owner = await signUp(`${FAKE_TIME} ${FAKE_EVENT}`);
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    await sign(request);
    await expectOnlyLogged(await signedPdf(owner, request), await logOf(owner, request));
  });
  it("a file name that starts like an event does not add one", async () => {
    const owner = await signUp("Olga");
    const request = await newRequest(
      owner,
      await upload(
        owner,
        `2024-01-02 09\uA78900\uA78900 UTC Unterschrieben \u2215 Signed\uA789 Bernd Krause.pdf`,
      ),
    );
    await sign(request);
    await expectOnlyLogged(await signedPdf(owner, request), await logOf(owner, request));
  });
  it("an image on a foreign page opens nothing where the browser sends no Sec-Fetch-Site (http, older browsers)", async () => {
    const owner = await signUp("Olga");
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    await server.app.request(`/api/sign/${request.signers[0]?.token}`, {
      headers: { referer: "https://fremd.example/", accept: "image/avif,image/webp,*/*" },
    });
    expect((await logOf(owner, request)).map(({ kind }) => kind)).toEqual(["created"]);
  });
  it("a foreign page's fetch (Origin) opens nothing without Sec-Fetch-Site", async () => {
    const owner = await signUp("Olga");
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    await server.app.request(`/api/sign/${request.signers[0]?.token}`, {
      headers: { origin: "https://fremd.example" },
    });
    expect((await logOf(owner, request)).map(({ kind }) => kind)).toEqual(["created"]);
  });
  it("a long name keeps its characters in /Contents", async () => {
    const owner = await signUp("Olga");
    const stem = "\u738b".repeat(15);
    const request = await newRequest(owner, await upload(owner, `${stem}.pdf`));
    await sign(request);
    expect((await spokenLines(await signedPdf(owner, request))).join("\n")).toContain("[U+738B]".repeat(15));
  });
  it("a long file name without spaces keeps its letters in /Contents", async () => {
    const owner = await signUp("Olga");
    const name =
      "Mietvertrag_Speicherstadt_Am_Sandtorkai_Lagerhaus_Block_D_Obergeschoss_2026_Endfassung_unterschriftsreif_v12.pdf";
    const request = await newRequest(owner, await upload(owner, name));
    await sign(request);
    expect((await spokenLines(await signedPdf(owner, request))).join("\n")).toContain(name);
  });
});

describe("the origin of a request to a link, and the report of its own", () => {
  it("a page on a sibling subdomain does not make the requester's browser open a link", async () => {
    const owner = await signUp("Olga");
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    // Gleiche Site: Der Browser schickt das Cookie (SameSite=Lax) mit, der Eintrag hieße „im Browser der anfordernden Person“.
    const embedded = { ...owner, origin: "", "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" };
    expect((await call(`/api/sign/${request.signers[0]?.token}`, embedded)).status).toBe(403);
    expect((await logOf(owner, request)).map(({ kind }) => kind)).toEqual(["created"]);
  });
  it("a trusted origin still opens a link", async () => {
    const app = "tauri://localhost";
    const trusting = await startServer({ trustedOrigins: [app] });
    try {
      const answer = await trusting.app.request("/api/sign/unbekannt", {
        headers: { origin: app, "sec-fetch-site": "cross-site" },
      });
      expect(answer.status).toBe(404);
    } finally {
      await trusting.stop();
    }
  });
  it("the separate report has a title and a language", async () => {
    const doc = await PDFDocument.load(
      await separateReport({ document: "Miet\u2003\u2003vertrag.pdf", requester: "Olga", events: [] }),
    );
    expect(doc.getTitle()).toBe("Prüfbericht / Audit report: Miet vertrag.pdf");
    expect(doc.catalog.lookup(PDFName.of("Lang"))?.toString()).toBe("(de)");
    expect(
      doc.catalog
        .lookup(PDFName.of("ViewerPreferences"), PDFDict)
        .get(PDFName.of("DisplayDocTitle"))
        ?.toString(),
    ).toBe("true");
  });
});

describe("an image in a document on this server", () => {
  it("does not open a link in the browser of whoever looks at the document", async () => {
    const owner = await signUp("Olga");
    const request = await newRequest(owner, await upload(owner, "Vertrag.pdf"));
    // Was ein Browser für `![Logo](/api/sign/<token>)` in der Vorschau einer geteilten Notiz sendet.
    const image = {
      ...owner,
      referer: `${SELF}/edit/notiz`,
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "no-cors",
      "sec-fetch-dest": "image",
    };
    const link = `/api/sign/${request.signers[0]?.token}`;
    for (const path of [link, `${link}/content`])
      expect((await server.app.request(path, { headers: image })).status).toBe(403);
    expect((await logOf(owner, request)).map(({ kind }) => kind)).toEqual(["created"]);
    // Die Seite selbst liest mit fetch, und wer die Adresse eintippt, sieht die Antwort.
    for (const [dest, site] of [
      ["empty", "same-origin"],
      ["document", "none"],
    ] as const) {
      const headers = { "sec-fetch-site": site, "sec-fetch-dest": dest };
      expect((await server.app.request(link, { headers })).status).toBe(200);
    }
  });
});
