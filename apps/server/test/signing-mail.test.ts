import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type SignatureRequest,
  serverInfoSchema,
  signatureEventSchema,
  signatureRequestSchema,
} from "@schreibzeug/files-api";
import { formular, hasPoppler, tempFile } from "@schreibzeug/pdf-sign/testing/pdfs";
import { eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteAccount } from "../src/accounts/delete";
import { connect, migrateDatabase } from "../src/db/database";
import { signatureMails, signatureSigners, user } from "../src/db/schema";
import { createMailer } from "../src/mail/mailer";
import { failInterruptedMails, MAILS_PER_DAY } from "../src/signing/mails";
import { startServer, type TestServer } from "./harness";
import { MAIL_CA, MAIL_PASSWORD, MAIL_USER, readMail, startMailServer } from "./mail-server";

/**
 * Der Server verschickt die Links selbst (#751): Jede Person mit Adresse bekommt ihren, und wer angefordert hat,
 * bekommt ihn nirgends zu sehen.
 */

const PUBLIC_URL = "https://office.example.org";
const ORIGIN = "http://localhost";
const field = { page: 0, x: 0.1, y: 0.8, width: 0.3, height: 0.08 };
const CLARA = { name: "Clara Diehl", email: "clara@example.org", fields: [field] };
const DORA = { name: "Dora Engel", email: "dora@example.org", fields: [{ ...field, x: 0.5 }] };
const EMIL = { name: "Emil Funk", email: "", fields: [{ ...field, y: 0.5 }] };
const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];

let server: TestServer;
let mails: Awaited<ReturnType<typeof startMailServer>>;
let refused: Set<string>;
let owner: string;
let logged: unknown[][];
let files: number;

beforeEach(async () => {
  refused = new Set();
  // Je Server eine eigene Liste: Was der vorige Test noch verschickt, meldet sich sonst im nächsten.
  const entries: unknown[][] = [];
  logged = entries;
  files = 0;
  mails = await startMailServer({
    onRcptTo: ({ address }, _session, done) =>
      refused.has(address) ? done(new Error("No such mailbox")) : done(),
  });
  const access = {
    host: "localhost",
    port: mails.port,
    security: "starttls",
    user: MAIL_USER,
    password: MAIL_PASSWORD,
  } as const;
  const from = { name: "Schreibzeug", address: "noreply@example.org" };
  server = await startServer({
    mail: {
      publicUrl: PUBLIC_URL,
      send: createMailer({ access, from, publicUrl: PUBLIC_URL }, { ca: MAIL_CA }),
    },
    log: (...entry: unknown[]) => void entries.push(entry),
  });
  owner = await server.signUp("Olga");
});
afterEach(async () => {
  await server.stop();
  await mails.stop();
});

const call = (path: string, init: RequestInit = {}, cookie = owner) =>
  server.app.request(path, {
    ...init,
    headers: {
      origin: ORIGIN,
      cookie,
      ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, { method: "POST", body: JSON.stringify(body), headers });

/** Jede Datei heißt anders, denn zwei gleiche Namen nimmt ein Ordner nicht. */
const upload = async () => {
  files += 1;
  const name = files === 1 ? "Vertrag.pdf" : `Vertrag ${files}.pdf`;
  const form = new FormData();
  form.append("file", new File([formular as Uint8Array<ArrayBuffer>], name));
  return (await (await call("/api/files", { method: "POST", body: form })).json()) as {
    id: string;
    version: number;
  };
};
const ask = async (
  signers: object[],
  more: object = { mail: true },
  headers: Record<string, string> = {},
) => {
  const file = await upload();
  return post(
    `/api/files/${file.id}/signature-requests`,
    { version: file.version, days: 7, signers, ...more },
    headers,
  );
};
const created = async (signers: object[], more?: object, headers?: Record<string, string>) => {
  const response = await ask(signers, more, headers);
  expect(response.status, await response.clone().text()).toBe(201);
  return signatureRequestSchema.parse(await response.json());
};
const read = async ({ id }: SignatureRequest) =>
  signatureRequestSchema.parse(await (await call(`/api/signature-requests/${id}`)).json());
const mailStates = (request: SignatureRequest) => request.signers.map(({ mail }) => mail);
/** Wartet, bis keine E-Mail des Vorgangs mehr unterwegs ist. */
const settled = (request: SignatureRequest) =>
  vi.waitFor(
    async () => {
      const now = await read(request);
      expect(mailStates(now)).not.toContain("sending");
      return now;
    },
    { timeout: 5_000 },
  );
const resend = (request: SignatureRequest, signer: number, cookie = owner) =>
  call(
    `/api/signature-requests/${request.id}/mail`,
    { method: "POST", body: JSON.stringify({ signer }) },
    cookie,
  );
const eventsOf = async ({ id }: SignatureRequest) =>
  signatureEventSchema
    .array()
    .parse(await (await call(`/api/signature-requests/${id}/events`)).json())
    .map(({ kind, signerName }) => [kind, signerName]);
/** Der Link in der E-Mail an die Adresse, ohne den Server davor. */
const linkTo = (address: string) => {
  const mail = mails.received.findLast(({ to }) => to.includes(address));
  const link = /https:\/\/\S+\/sign\/(\S+)/.exec(readMail(mail?.raw ?? "").text);
  return { url: link?.[0], token: link?.[1] ?? "" };
};
const guest = (path: string, body?: unknown) =>
  server.app.request(`/api/sign/${path}`, {
    method: body ? "POST" : "GET",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

describe("asking for signatures by email", () => {
  it("sends each person with an address their own link, and keeps it from who asked", async () => {
    const request = await created([CLARA, DORA, EMIL]);
    expect(request.signers.map(({ token }) => token === null)).toEqual([true, true, false]);
    expect(mailStates(request)).toEqual(["sending", "sending", null]);
    const done = await settled(request);
    expect(mailStates(done)).toEqual(["sent", "sent", null]);

    expect(mails.received.map(({ to, secure }) => [to, secure])).toEqual([
      [["clara@example.org"], true],
      [["dora@example.org"], true],
    ]);
    const [clara, dora] = [linkTo("clara@example.org"), linkTo("dora@example.org")];
    expect(clara.url).toBe(`${PUBLIC_URL}/sign/${clara.token}`);
    expect(await (await guest(clara.token)).json()).toMatchObject({
      signerName: "Clara Diehl",
      mailed: true,
    });
    expect(await (await guest(dora.token)).json()).toMatchObject({ signerName: "Dora Engel" });
    expect(await (await guest(request.signers[2]?.token ?? "")).json()).toMatchObject({ mailed: false });

    const answers = [
      await call(`/api/signature-requests/${request.id}`),
      await call("/api/signature-requests"),
      await call(`/api/files/${request.fileId}/signature-requests`),
      await call(`/api/signature-requests/${request.id}/events`),
      await resend(request, 0),
      await call(`/api/signature-requests/${request.id}`, { method: "DELETE" }),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      const text = await answer.text();
      for (const { token } of [clara, dora]) expect(text).not.toContain(token);
    }
    expect(JSON.stringify(logged)).not.toMatch(/clara|dora|\/sign\//);
  });

  it("writes in the language of who asked, and takes the link's address only from the settings", async () => {
    const english = await created([CLARA], undefined, {
      "accept-language": "en-GB,en;q=0.9",
      host: "evil.example",
      "x-forwarded-host": "evil.example",
    });
    await settled(english);
    const mail = readMail(mails.received[0]?.raw ?? "");
    expect(mail.header("subject")).toBe("Signature requested");
    expect(mail.text).toContain(`${PUBLIC_URL}/sign/`);
    expect(mail.text).not.toContain("evil");
  });

  it("sends nothing unless it is asked to, so Kontext and other programs get the links as before", async () => {
    const request = await created([CLARA], {});
    expect(mailStates(request)).toEqual([null]);
    expect((await guest(request.signers[0]?.token ?? "")).status).toBe(200);
    await new Promise((done) => setTimeout(done, 50));
    expect(mails.received).toEqual([]);
    expect((await resend(request, 0)).status).toBe(409);
  });

  it("tells the app whether it can, and refuses where there is no mail server", async () => {
    const infoOf = async (of: TestServer) =>
      serverInfoSchema.parse(await (await of.app.request("/api/info")).json());
    expect(await infoOf(server)).toMatchObject({ mode: "server", signatureMail: true });
    const without = await startServer();
    try {
      expect(await infoOf(without)).toEqual({ mode: "server" });
      await server.stop();
      server = without;
      owner = await server.signUp("Olga");
      const refusedAnswer = await ask([CLARA]);
      expect(refusedAnswer.status).toBe(400);
      expect(await refusedAnswer.json()).toMatchObject({ error: { code: "signing_mail_not_set_up" } });
    } finally {
      if (server !== without) await without.stop();
    }
  });
});

describe("an email that does not go out", () => {
  it("leaves the request open and can be sent again, with the same link", async () => {
    refused.add("clara@example.org");
    const request = await settled(await created([CLARA, DORA]));
    expect(request.status).toBe("open");
    expect(mailStates(request)).toEqual(["failed", "sent"]);
    expect(await eventsOf(request)).toEqual([
      ["created", null],
      ["mailed", "Dora Engel"],
    ]);
    expect(JSON.stringify(logged)).toContain("No such mailbox");
    expect(JSON.stringify(logged)).not.toContain("clara");

    refused.clear();
    const again = await resend(request, 0);
    expect(again.status).toBe(200);
    expect(signatureRequestSchema.parse(await again.json()).signers[0]).toMatchObject({
      mail: "sending",
      token: null,
    });
    expect(mailStates(await settled(request))).toEqual(["sent", "sent"]);
    const { token } = linkTo("clara@example.org");
    expect((await guest(token)).status).toBe(200);
    expect((await eventsOf(request)).filter(([kind]) => kind === "mailed")).toEqual([
      ["mailed", "Dora Engel"],
      ["mailed", "Clara Diehl"],
    ]);
  });

  it("does not make anyone wait for a mail server that hangs", async () => {
    await server.stop();
    const never = Promise.withResolvers<{ ok: true }>();
    server = await startServer({ mail: { publicUrl: PUBLIC_URL, send: () => never.promise } });
    owner = await server.signUp("Olga");
    const request = await created([CLARA]);
    expect(mailStates(request)).toEqual(["sending"]);
    expect((await resend(request, 0)).status).toBe(409);
    never.resolve({ ok: true });
    expect(mailStates(await settled(request))).toEqual(["sent"]);
  });

  it("counts as not sent when the server stopped in between", async () => {
    const request = await settled(await created([CLARA]));
    server.db.update(signatureMails).set({ status: "sending" }).run();
    failInterruptedMails(server.db);
    expect(mailStates(await read(request))).toEqual(["failed"]);
    expect((await resend(request, 0)).status).toBe(200);
  });

  it("is looked after when the server starts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schreibzeug-mail-"));
    const open = () => connect(join(dir, "schreibzeug.db"));
    const before = open();
    migrateDatabase(before.db);
    before.db.insert(signatureMails).values({ language: "de", at: new Date(), status: "sending" }).run();
    before.close();
    const child = Bun.spawn(["bun", join(import.meta.dirname, "../src/main.ts")], {
      env: { ...process.env, NODE_ENV: "test", PORT: "39873", SCHREIBZEUG_DATA_DIR: dir },
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      let printed = "";
      for await (const text of child.stdout.pipeThrough(new TextDecoderStream())) {
        printed += text;
        if (/localhost:\d+\n/.test(printed)) break;
      }
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
    const after = open();
    expect(after.db.select().from(signatureMails).all()).toMatchObject([{ status: "failed" }]);
    after.close();
    await rm(dir, { recursive: true, force: true });
  }, 20_000);

  it("is logged at the time the mail server took it, not when it was asked for", async () => {
    await server.stop();
    const answer = Promise.withResolvers<{ ok: true }>();
    server = await startServer({ mail: { publicUrl: PUBLIC_URL, send: () => answer.promise } });
    owner = await server.signUp("Olga");
    const request = await created([CLARA]);
    await new Promise((done) => setTimeout(done, 30));
    const taken = Date.now();
    answer.resolve({ ok: true });
    await settled(request);
    const events = await (await call(`/api/signature-requests/${request.id}/events`)).json();
    const mailed = signatureEventSchema
      .array()
      .parse(events)
      .find(({ kind }) => kind === "mailed");
    expect(Date.parse(mailed?.at ?? "")).toBeGreaterThanOrEqual(taken);
  });

  it("does not hold up the next one when something breaks", async () => {
    await server.stop();
    const log: string[] = [];
    server = await startServer({
      log: (message) => void log.push(message),
      mail: {
        publicUrl: PUBLIC_URL,
        send: async ({ to }) => {
          if (to === CLARA.email) throw new Error("kaputt");
          return { ok: true };
        },
      },
    });
    owner = await server.signUp("Olga");
    const request = await created([CLARA, DORA]);
    await vi.waitFor(async () => expect(mailStates(await read(request))[1]).toBe("sent"));
    expect(log).toEqual(["[signing] Sending a link failed:"]);
  });

  it("is not sent once the request is cancelled", async () => {
    await server.stop();
    const first = Promise.withResolvers<{ ok: true }>();
    const sent: string[] = [];
    server = await startServer({
      mail: {
        publicUrl: PUBLIC_URL,
        send: ({ to }) => {
          sent.push(to);
          return first.promise;
        },
      },
    });
    owner = await server.signUp("Olga");
    const request = await created([CLARA, DORA]);
    await vi.waitFor(() => expect(sent).toEqual(["clara@example.org"]));
    await call(`/api/signature-requests/${request.id}`, { method: "DELETE" });
    first.resolve({ ok: true });
    expect(mailStates(await settled(request))).toEqual(["sent", "failed"]);
    expect(sent).toEqual(["clara@example.org"]);
  });
});

describe("in order", () => {
  const ORDERED = { mail: true, ordered: true };
  const signAs = (email: string, headers: Record<string, string> = {}) =>
    call(`/api/sign/${linkTo(email).token}/sign`, {
      method: "POST",
      body: JSON.stringify({ strokes: STROKES }),
      headers: { cookie: "", ...headers },
    });

  it("sends each email only when it is the person's turn, in the language of who asked", async () => {
    const request = await settled(await created([CLARA, DORA], ORDERED, { "accept-language": "en" }));
    expect(mailStates(request)).toEqual(["sent", "planned"]);
    // Auch ein Link, der noch nicht verschickt ist, bleibt verborgen, und vorziehen lässt er sich nicht.
    expect(request.signers.map(({ token }) => token)).toEqual([null, null]);
    expect((await resend(request, 1)).status).toBe(409);
    expect(mails.received).toHaveLength(1);
    expect((await signAs("clara@example.org", { "accept-language": "de" })).status).toBe(200);
    expect(mailStates(await settled(request))).toEqual(["sent", "sent"]);
    expect(mails.received.map(({ to }) => to)).toEqual([["clara@example.org"], ["dora@example.org"]]);
    expect(readMail(mails.received[1]?.raw ?? "").header("subject")).toBe("Signature requested");
    expect((await signAs("dora@example.org")).status).toBe(200);
    expect(mails.received).toHaveLength(2);
    expect((await read(request)).status).toBe("completed");
  });

  it("waits for someone without an address too", async () => {
    const request = await settled(await created([EMIL, DORA], ORDERED));
    expect(mailStates(request)).toEqual([null, "planned"]);
    expect(mails.received).toEqual([]);
    const signed = await guest(`${request.signers[0]?.token}/sign`, { strokes: STROKES });
    expect(await signed.json()).toEqual({ completed: false });
    expect(mailStates(await settled(request))).toEqual([null, "sent"]);
  });

  it("keeps the signature when the next email fails, and that one can then be sent again", async () => {
    refused.add(DORA.email);
    const request = await settled(await created([CLARA, DORA], ORDERED));
    expect((await signAs("clara@example.org")).status).toBe(200);
    const failed = await settled(request);
    expect(failed.signers.map(({ status }) => status)).toEqual(["signed", "pending"]);
    expect(mailStates(failed)).toEqual(["sent", "failed"]);
    refused.clear();
    expect((await resend(request, 1)).status).toBe(200);
    expect(mailStates(await settled(request))).toEqual(["sent", "sent"]);
  });

  it("sends nothing more once someone declined", async () => {
    const request = await settled(await created([CLARA, DORA], ORDERED));
    expect((await guest(`${linkTo("clara@example.org").token}/decline`, {})).status).toBe(200);
    expect(mailStates(await read(request))).toEqual(["sent", "planned"]);
    expect(mails.received).toHaveLength(1);
  });
});

describe("sending again", () => {
  it("is only for the owner, and only while the person can still sign", async () => {
    const request = await settled(await created([CLARA, DORA, EMIL]));
    const stranger = await server.signUp("Fremd");
    expect((await resend(request, 0, stranger)).status).toBe(404);
    expect((await resend(request, 0, "")).status).toBe(401);
    expect((await resend(request, 9)).status).toBe(409);
    expect((await resend(request, 2)).status).toBe(409);
    const before = mails.received.length;
    expect((await guest(`${linkTo("clara@example.org").token}/sign`, { strokes: STROKES })).status).toBe(200);
    expect((await resend(request, 0)).status).toBe(409);
    await call(`/api/signature-requests/${request.id}`, { method: "DELETE" });
    expect((await resend(request, 1)).status).toBe(409);
    expect(mails.received).toHaveLength(before);
  });
});

describe("the limit per account and day", () => {
  /** So tun, als hätte das Konto schon so viele verschickt. */
  const pretend = (count: number, at = new Date()) => {
    const [row] = server.db.select().from(signatureMails).all();
    if (!row) throw new Error("Noch keine E-Mail.");
    const { id: _, ...mail } = row;
    server.db
      .insert(signatureMails)
      .values(Array.from({ length: count }, () => ({ ...mail, signerId: null, at })))
      .run();
  };

  it("counts every email, also sent again and of files that are gone, and refuses before anything is made", async () => {
    const request = await settled(await created([CLARA]));
    pretend(MAILS_PER_DAY - 3);
    expect((await resend(request, 0)).status).toBe(200);
    await settled(request);
    // Die Datei endgültig zu löschen, gibt nichts zurück.
    await call(`/api/nodes/${request.fileId}/trash`, { method: "POST" });
    await call(`/api/nodes/${request.fileId}`, { method: "DELETE" });
    const over = await ask([CLARA, DORA]);
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ error: { code: "signing_mail_limit" } });
    expect(await (await call("/api/signature-requests")).json()).toEqual([]);
    const last = await settled(await created([CLARA]));
    expect((await resend(last, 0)).status).toBe(429);
    // Ohne Versand geht es weiter, und ein anderes Konto hat seine eigene Zahl.
    expect((await ask([CLARA, DORA], {})).status).toBe(201);
    owner = await server.signUp("Paul");
    expect((await ask([CLARA, DORA])).status).toBe(201);
  });

  it("holds for emails in order too, on the day they go out and not only when they are planned", async () => {
    const ORDERED = { mail: true, ordered: true };
    const toClara = await created([EMIL, CLARA], ORDERED);
    const toDora = await created([EMIL, DORA], ORDERED);
    // Vorgemerkt vor zwei Tagen, und heute ist noch Platz für eine.
    const earlier = new Date(Date.now() - 48 * 60 * 60 * 1000);
    server.db.update(signatureMails).set({ at: earlier }).run();
    pretend(MAILS_PER_DAY - 1);
    for (const { signers } of [toClara, toDora]) {
      const signed = await guest(`${signers[0]?.token}/sign`, { strokes: STROKES });
      expect(signed.status).toBe(200);
    }
    const [first, second] = [await settled(toClara), await settled(toDora)];
    expect(mails.received.map(({ to }) => to)).toEqual([["clara@example.org"]]);
    expect([mailStates(first), mailStates(second)]).toEqual([
      [null, "sent"],
      [null, "failed"],
    ]);
    // Wer den Server betreibt, erfährt es auch, aber nicht, für wen und womit.
    expect(logged).toEqual([[expect.stringMatching(/did not go out: .*limit/)]]);
    expect(JSON.stringify(logged)).not.toMatch(/dora|sign\//i);
    // Am nächsten Tag geht sie mit „Erneut senden“ hinaus.
    expect((await resend(second, 1)).status).toBe(429);
    server.db.update(signatureMails).set({ at: earlier }).run();
    expect((await resend(second, 1)).status).toBe(200);
    expect(mailStates(await settled(second))).toEqual([null, "sent"]);
  });

  it("goes on with the new owner when an account is deleted and its files are transferred", async () => {
    owner = await server.signUp("Paul");
    const ORDERED = { mail: true, ordered: true };
    const requests = [await created([EMIL, CLARA], ORDERED), await created([EMIL, DORA], ORDERED)];
    const idOf = (name: string) =>
      server.db.select().from(user).where(eq(user.name, name)).get()?.id as string;
    const [olga, paul] = [idOf("Olga"), idOf("Paul")];
    const files = { action: "transfer", to: olga } as const;
    const plan = { actor: olga, target: paul, files, folderName: (name: string) => name };
    expect(deleteAccount(server.db, plan)).toMatchObject({ ok: true });
    server.db
      .update(signatureMails)
      .set({ at: new Date(Date.now() - 48 * 60 * 60 * 1000) })
      .run();
    const today = { sentBy: olga, language: "de", at: new Date(), status: "sent" } as const;
    server.db
      .insert(signatureMails)
      .values(Array.from({ length: MAILS_PER_DAY }, () => today))
      .run();
    for (const { signers } of requests) {
      const signed = await guest(`${signers[0]?.token}/sign`, { strokes: STROKES });
      expect(signed.status).toBe(200);
    }
    const states = server.db
      .select({ status: signatureMails.status })
      .from(signatureMails)
      .where(isNotNull(signatureMails.signerId))
      .all();
    expect(states).toEqual([{ status: "failed" }, { status: "failed" }]);
    expect(mails.received).toEqual([]);
  });

  it("keeps no one from asking without email, even when a transfer brought more than a day's worth", async () => {
    const ORDERED = { mail: true, ordered: true };
    await created([EMIL, CLARA], ORDERED);
    pretend(MAILS_PER_DAY - 1);
    const olga = owner;
    owner = await server.signUp("Paul");
    await created([EMIL, DORA], ORDERED);
    const idOf = (name: string) =>
      server.db.select().from(user).where(eq(user.name, name)).get()?.id as string;
    const files = { action: "transfer", to: idOf("Olga") } as const;
    const plan = { actor: idOf("Olga"), target: idOf("Paul"), files, folderName: (name: string) => name };
    expect(deleteAccount(server.db, plan)).toMatchObject({ ok: true });
    owner = olga;
    expect((await ask([CLARA])).status).toBe(429);
    expect((await ask([CLARA], {})).status).toBe(201);
  });

  it("counts an email in order only once when it goes out on the day it was planned", async () => {
    const request = await created([EMIL, CLARA], { mail: true, ordered: true });
    pretend(MAILS_PER_DAY - 1);
    expect((await guest(`${request.signers[0]?.token}/sign`, { strokes: STROKES })).status).toBe(200);
    expect(mailStates(await settled(request))).toEqual([null, "sent"]);
  });

  it("starts anew after a day, and then forgets what belongs to no request", async () => {
    await settled(await created([CLARA]));
    pretend(MAILS_PER_DAY, new Date(Date.now() - 25 * 60 * 60 * 1000));
    await settled(await created([CLARA]));
    expect(server.db.select().from(signatureMails).all()).toHaveLength(2);
  });
});

describe("how the link got there", () => {
  it.skipIf(!hasPoppler)("stands in the audit report, for each person", async () => {
    const request = await settled(await created([CLARA, EMIL]));
    await guest(`${linkTo("clara@example.org").token}/sign`, { strokes: STROKES });
    const [, emil] = server.db
      .select()
      .from(signatureSigners)
      .where(eq(signatureSigners.requestId, request.id))
      .orderBy(signatureSigners.position)
      .all();
    expect((await guest(`${emil?.token}/sign`, { strokes: STROKES })).status).toBe(200);
    const { resultFileId, reportFileId } = await read(request);
    expect(reportFileId).toBeNull();
    const pdf = new Uint8Array(await (await call(`/api/files/${resultFileId}/content`)).arrayBuffer());
    const text = execFileSync("pdftotext", ["-f", "3", tempFile(pdf, "bericht.pdf"), "-"], {
      encoding: "utf8",
    });
    const line = text.replace(/\s+/g, " ");
    expect(line).toContain(
      "E-Mail mit dem Link vom Mailserver angenommen / Email with the link accepted by the mail server: Clara Diehl",
    );
    expect(line).not.toMatch(/Mailserver angenommen[^:]*: Emil/);
    expect(line).toContain("ohne ihn der anfordernden Person zu zeigen");
    expect(line).toContain("Die übrigen Links hat sie selbst weitergegeben");
    expect(line).not.toContain("example.org");
  });

  it.skipIf(!hasPoppler)(
    "does not say the requester passed on a link whose email seemed to fail",
    async () => {
      refused.add(CLARA.email);
      const request = await settled(await created([CLARA]));
      expect(mailStates(request)).toEqual(["failed"]);
      // Die E-Mail kam trotzdem an: Nur die Antwort des Mailservers ging verloren.
      const [clara] = server.db.select().from(signatureSigners).all();
      expect((await guest(`${clara?.token}/sign`, { strokes: STROKES })).status).toBe(200);
      const { resultFileId } = await read(request);
      const pdf = new Uint8Array(await (await call(`/api/files/${resultFileId}/content`)).arrayBuffer());
      const text = execFileSync("pdftotext", ["-f", "3", tempFile(pdf, "bericht.pdf"), "-"], {
        encoding: "utf8",
      }).replace(/\s+/g, " ");
      expect(text).not.toContain("weitergegeben, nicht Schreibzeug");
      expect(text).toContain("oder der Mailserver hat die Annahme nicht bestätigt");
    },
  );
});
