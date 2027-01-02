import {
  apiError,
  createSignatureRequestSchema,
  declineSchema,
  nodeIdSchema,
  prefersEnglish,
  resendMailSchema,
  type SignatureRequest,
  type Signing as SigningView,
  signSchema,
} from "@schreibzeug/files-api";
import { rateLimitKey } from "@speicherstadt/auth-security";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { CLIENT_IP_HEADER } from "../auth/client-ip";
import { fromTrustedOrigin } from "../auth/origin";
import { findNode } from "../files/repository";
import { respond, validate } from "../files/routes";
import { contentDisposition } from "../files/serialize";
import { fail, type Result, statusOf } from "../result";
import { type AuthEnv, refuseReadToken } from "../session/context";
import { type DeliveryDeps, planAgain, startDelivery, type WithMails } from "./delivery";
import { hasStoredIp, logOf, type Visitor } from "./events";
import {
  declineWithLink,
  openWithLink,
  type RequestDeps,
  type SigningDeps,
  signingContent,
  signWithLink,
  startRequest,
} from "./flow";
import type { Language } from "./letter";
import {
  cancelRequest,
  findOwnRequest,
  listOwnRequests,
  listRequests,
  type RequestView,
  type Signing,
} from "./requests";
import { createThrottle } from "./throttle";

/**
 * Unterschriften anfordern: Die Routen der Person, der die Datei gehört (hinter `requireUser`), und
 * die der Personen, die über ihren Link ohne Konto unterschreiben (davor, wie `GET /invites/:token`).
 */

const idParam = z.object({ id: nodeIdSchema });
const tokenParam = z.object({ token: z.string().min(1).max(100) });

export const toSignatureRequest = (request: RequestView): SignatureRequest => ({
  id: request.id,
  fileId: request.fileId,
  version: request.version,
  status: request.shownStatus,
  createdAt: request.createdAt.toISOString(),
  expiresAt: request.expiresAt.toISOString(),
  resultFileId: request.resultFileId,
  reportFileId: request.reportFileId,
  ordered: request.ordered,
  signers: request.signers.map((signer) => ({
    name: signer.name,
    email: signer.email,
    // Ein verschickter Link gehört nur der Person, die ihn bekommt.
    token: signer.mail === null ? signer.token : null,
    mail: signer.mail,
    status: signer.status,
    signedAt: signer.signedAt?.toISOString() ?? null,
    declineReason: signer.declineReasonForOwner ? signer.declineReason : null,
    fields: signer.fields,
  })),
});

const toSigning = (
  { node, requesterName, signer, request, fields, waitingFor, mailed }: Signing,
  logsIp: boolean,
): SigningView => ({
  fileName: node.name,
  requesterName,
  signerName: signer.name,
  expiresAt: request.expiresAt.toISOString(),
  fields,
  waitingFor,
  hasEmail: signer.email !== "",
  mailed,
  logsIp,
});

/** SCHREIBZEUG_SIGNING_LOG_IP: Ohne sie kommt keine Adresse ins Protokoll und keine heraus. */
type LogDeps = { logSigningIp: boolean };

/** Die Adresse fürs Protokoll; das Begrenzen der Versuche (unten) zählt sie auch ohne die Einstellung. */
const loggedIp = (c: Context, { logSigningIp }: LogDeps): string | null =>
  (logSigningIp && c.req.header(CLIENT_IP_HEADER)) || null;

/** Die Sprache der Oberfläche der Person, die fragt. */
const languageOf = (c: Context): Language => (prefersEnglish(c.req.header("accept-language")) ? "en" : "de");

/** Ein PDF als Download, nie im Cache und nie als etwas anderes gelesen (wie GET /files/:id/content). */
const pdfHeaders = (name: string) => ({
  "content-type": "application/pdf",
  "content-disposition": contentDisposition(name),
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
});

/**
 * Nur für den Eigentümer der Datei. Was die Links enthält, ist nichts für einen Schlüssel, der nur lesen
 * darf (wie `GET /nodes/:id/invites`): Mit einem Link unterschreibt man. Eine Sitzung, ein Schlüssel zum
 * Schreiben und ein Token von Kontext (auth/bearer.ts) legen Vorgänge selbst an und bekommen die Links,
 * die der Server nicht selbst verschickt, dabei ohnehin; mit seinem Token verschickt Kontext sie (docs/kontext.md).
 */
export const signatureRequestRoutes = (deps: RequestDeps & LogDeps & Pick<DeliveryDeps, "log">) => {
  /** Antwortet mit dem Vorgang, ohne auf den Mailserver zu warten; wie es ausging, steht danach an der Person. */
  const respondAndDeliver = (c: Context, planned: Result<WithMails>, status: 200 | 201) => {
    if (planned.ok) void startDelivery(deps, planned.value.mails);
    return respond(c, planned, ({ request }) => toSignatureRequest(request), status);
  };
  return new Hono<AuthEnv>()
    .post(
      "/files/:id/signature-requests",
      validate("param", idParam),
      validate("json", createSignatureRequestSchema),
      async (c) =>
        respondAndDeliver(
          c,
          await startRequest(
            deps,
            c.var.user.id,
            c.req.valid("param").id,
            { ...c.req.valid("json"), language: languageOf(c) },
            { ip: loggedIp(c, deps), userId: c.var.user.id },
            new Date(),
          ),
          201,
        ),
    )
    .get("/files/:id/signature-requests", refuseReadToken, validate("param", idParam), (c) =>
      respond(c, listRequests(deps.db, c.var.user.id, c.req.valid("param").id, new Date()), (requests) =>
        requests.map(toSignatureRequest),
      ),
    )
    .get("/signature-requests", refuseReadToken, (c) =>
      c.json(listOwnRequests(deps.db, c.var.user.id, new Date()).map(toSignatureRequest)),
    )
    .get("/signature-requests/:id", refuseReadToken, validate("param", idParam), (c) =>
      respond(
        c,
        findOwnRequest(deps.db, c.var.user.id, c.req.valid("param").id, new Date()),
        toSignatureRequest,
      ),
    )
    .get("/signature-requests/:id/events", refuseReadToken, validate("param", idParam), (c) =>
      respond(c, findOwnRequest(deps.db, c.var.user.id, c.req.valid("param").id, new Date()), (request) =>
        logOf(deps.db, request, deps.logSigningIp),
      ),
    )
    .get("/signature-requests/:id/content", validate("param", idParam), async (c) => {
      const found = findOwnRequest(deps.db, c.var.user.id, c.req.valid("param").id, new Date());
      if (!found.ok) return c.json({ error: found.error }, statusOf(found.error.kind));
      const file = findNode(deps.db, c.var.user.id, found.value.fileId);
      const bytes = await deps.blobs.get(found.value.currentSha256);
      return c.body(
        bytes as Uint8Array<ArrayBuffer>,
        200,
        pdfHeaders(file.ok ? file.value.node.name : "Datei.pdf"),
      );
    })
    .post(
      "/signature-requests/:id/mail",
      validate("param", idParam),
      validate("json", resendMailSchema),
      (c) => {
        const person = {
          id: c.req.valid("param").id,
          at: c.req.valid("json").signer,
          language: languageOf(c),
        };
        const planned = deps.mail
          ? deps.db.transaction((tx) => planAgain(tx, c.var.user.id, person, new Date()))
          : fail("invalid", "signing_mail_not_set_up");
        return respondAndDeliver(c, planned, 200);
      },
    )
    .delete("/signature-requests/:id", validate("param", idParam), (c) =>
      respond(
        c,
        cancelRequest(deps.db, c.var.user.id, c.req.valid("param").id, loggedIp(c, deps), new Date()),
        toSignatureRequest,
      ),
    );
};

const notFromHere = {
  error: apiError("forbidden", "foreign_origin"),
};

/** Genug für eine Unterschrift mit vielen Punkten (files-api MAX_POINTS), weit unter dem Rest der API. */
const SIGN_BODY_BYTES = 1024 * 1024;

/**
 * Für die Person mit dem Link, ohne Konto und ohne Sitzung: Der Link allein berechtigt, und nur für
 * ihren Teil dieses Vorgangs. Was etwas ändert, muss von einer Seite dieses Servers kommen (wie
 * auth/origin.ts für Sitzungen): Eine fremde Seite, die den Link kennt, unterschreibt nicht im Namen
 * der Person.
 */
/**
 * Wie oft: je Link zehn Versuche zu unterschreiben oder abzulehnen in der Minute (gelingt einer, gilt
 * der Link nicht mehr), je Adresse 120 Anfragen an Links überhaupt, damit niemand in Ruhe rät oder
 * den Server mit Unterschriften beschäftigt. Eine IPv6-Adresse zählt mit ihrem Netz (/64,
 * `rateLimitKey`, wie Better Auth): Daraus kann jeder Anschluss für jede Anfrage eine neue nehmen.
 * Ohne bekannte Adresse (CLIENT_IP_HEADER fehlt) zählt nur der Link; ein Link, der länger ist, als
 * Links sein können, zählt nicht und scheitert an `tokenParam`.
 */
const MINUTE = 60_000;
export const SIGN_ATTEMPTS_PER_LINK = 10;
export const REQUESTS_PER_ADDRESS = 120;

const tooMany = (retryAfter: number) => ({
  body: { error: apiError("too_many_requests", "too_many_requests") },
  headers: { "retry-after": String(retryAfter) },
});

type GuestDeps = SigningDeps &
  LogDeps &
  DeliveryDeps & {
    trustedOrigins: readonly string[];
    /** Das Konto, mit dem der Browser angemeldet ist: Das Protokoll sagt, wenn es das der anfordernden Person ist. */
    signedInUser: (headers: Headers) => Promise<string | null>;
  };

export const signingRoutes = (deps: GuestDeps) => {
  const visitorOf = async (c: Context): Promise<Visitor> => ({
    ip: loggedIp(c, deps),
    userId: await deps.signedInUser(c.req.raw.headers),
  });
  const perLink = createThrottle({ limit: SIGN_ATTEMPTS_PER_LINK, windowMs: MINUTE });
  const perAddress = createThrottle({ limit: REQUESTS_PER_ADDRESS, windowMs: MINUTE });
  const limit = bodyLimit({
    maxSize: SIGN_BODY_BYTES,
    onError: (c) => c.json({ error: apiError("too_large", "signature_too_large") }, 413),
  });
  return new Hono()
    .use("/sign/*", async (c, next) => {
      const address = c.req.header(CLIENT_IP_HEADER);
      const counted = address ? perAddress(rateLimitKey(address) ?? address) : { allowed: true as const };
      if (!counted.allowed) {
        const refused = tooMany(counted.retryAfter);
        return c.json(refused.body, 429, refused.headers);
      }
      await next();
    })
    .use("/sign/:token/*", async (c, next) => {
      const token = tokenParam.safeParse({ token: c.req.param("token") });
      if (c.req.method === "POST" && token.success) {
        const counted = perLink(token.data.token);
        if (!counted.allowed) {
          const refused = tooMany(counted.retryAfter);
          return c.json(refused.body, 429, refused.headers);
        }
      }
      await next();
    })
    .use("/sign/:token/*", async (c, next) => {
      // Auch Lesen schreibt ins Protokoll: Ein Bild auf einer fremden Seite öffnet keinen Link für die Person davor.
      // Ohne Sec-Fetch-Site (http, ältere Browser) zählen Origin und Referer; „none“ ist die Adresszeile.
      const typed = c.req.method !== "POST" && c.req.header("sec-fetch-site") === "none";
      // Auch ein Bild in einem Dokument hier öffnet keinen: Die Seite liest mit fetch („empty“).
      const embedded = !["empty", "document"].includes(c.req.header("sec-fetch-dest") ?? "empty");
      if (embedded || (!typed && !fromTrustedOrigin(c.req.raw, deps.trustedOrigins))) {
        return c.json(notFromHere, 403);
      }
      await next();
    })
    .get("/sign/:token", validate("param", tokenParam), async (c) =>
      respond(c, openWithLink(deps, c.req.valid("param").token, await visitorOf(c), new Date()), (signing) =>
        // Auch eine Adresse von vor dem Ausschalten ist gespeichert, und die Person soll es wissen.
        toSigning(signing, deps.logSigningIp || hasStoredIp(deps.db, signing.signer.id)),
      ),
    )
    .get("/sign/:token/content", validate("param", tokenParam), async (c) => {
      const found = await signingContent(deps, c.req.valid("param").token, await visitorOf(c), new Date());
      if (!found.ok) return c.json({ error: found.error }, statusOf(found.error.kind));
      return c.body(found.value.bytes as Uint8Array<ArrayBuffer>, 200, pdfHeaders(found.value.name));
    })
    .post(
      "/sign/:token/sign",
      limit,
      validate("param", tokenParam),
      validate("json", signSchema),
      async (c) => {
        const signed = await signWithLink(
          deps,
          c.req.valid("param").token,
          c.req.valid("json"),
          await visitorOf(c),
          () => new Date(),
        );
        if (signed.ok) void startDelivery(deps, signed.value.mails);
        return respond(c, signed, ({ completed }) => ({ completed }));
      },
    )
    .post(
      "/sign/:token/decline",
      limit,
      validate("param", tokenParam),
      validate("json", declineSchema),
      async (c) =>
        respond(
          c,
          declineWithLink(
            deps,
            c.req.valid("param").token,
            c.req.valid("json"),
            await visitorOf(c),
            new Date(),
          ),
          () => ({ declined: true }),
        ),
    );
};
