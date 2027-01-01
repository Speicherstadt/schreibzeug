import type { SignatureField, SignatureRequestStatus, SignerMail } from "@schreibzeug/files-api";
import { and, asc, count, desc, eq, exists, gt, inArray, isNull, lt, ne, notExists, or } from "drizzle-orm";
import type { Queryable } from "../db/database";
import {
  type NodeRow,
  nodes,
  type SignatureFieldRow,
  type SignatureRequestRow,
  type SignatureSignerRow,
  signatureFields,
  signatureRequests,
  signatureSigners,
  user,
} from "../db/schema";
import { requireRole, type UserId } from "../files/access";
import { DAY, newToken } from "../files/invites";
import { fail, ok, type Result } from "../result";
import { recordEvent, type Visitor } from "./events";
import { lastMails } from "./mails";

/**
 * Der Vorgang in der Datenbank: anlegen, lesen, abbrechen, und was eine Person über ihren Link tut.
 * Alles hier ist synchron (bun:sqlite, db/database.ts); Blobs und PDF liegen in flow.ts.
 */

export type SignerInput = { name: string; email: string; fields: SignatureField[] };

export type SignerView = SignatureSignerRow & {
  fields: SignatureField[];
  /** Ihre letzte E-Mail mit dem Link; null, wenn die anfordernde Person ihn selbst weitergibt. */
  mail: SignerMail | null;
};
export type RequestView = SignatureRequestRow & {
  signers: SignerView[];
  shownStatus: SignatureRequestStatus;
};

/** Offen und über die Frist heißt abgelaufen; gespeichert wird das nicht, die Zeit entscheidet. */
const shownStatusOf = (request: SignatureRequestRow, now: Date): SignatureRequestStatus =>
  request.status === "open" && request.expiresAt.getTime() <= now.getTime() ? "expired" : request.status;

const fieldOf = ({ page, x, y, width, height }: SignatureFieldRow): SignatureField => ({
  page,
  x,
  y,
  width,
  height,
});

const fieldsBySigner = (db: Queryable, signerIds: string[]): Map<string, SignatureField[]> => {
  const rows =
    signerIds.length === 0
      ? []
      : db
          .select()
          .from(signatureFields)
          .where(inArray(signatureFields.signerId, signerIds))
          .orderBy(asc(signatureFields.position))
          .all();
  const grouped = new Map<string, SignatureField[]>();
  for (const row of rows) grouped.set(row.signerId, [...(grouped.get(row.signerId) ?? []), fieldOf(row)]);
  return grouped;
};

const viewsOf = (db: Queryable, requests: SignatureRequestRow[], now: Date): RequestView[] => {
  if (requests.length === 0) return [];
  const signers = db
    .select()
    .from(signatureSigners)
    .where(
      inArray(
        signatureSigners.requestId,
        requests.map((request) => request.id),
      ),
    )
    .orderBy(asc(signatureSigners.position))
    .all();
  const signerIds = signers.map((signer) => signer.id);
  const fields = fieldsBySigner(db, signerIds);
  const mails = lastMails(db, signerIds);
  return requests.map((request) => ({
    ...request,
    shownStatus: shownStatusOf(request, now),
    signers: signers
      .filter((signer) => signer.requestId === request.id)
      .map((signer) => ({
        ...signer,
        fields: fields.get(signer.id) ?? [],
        mail: mails.get(signer.id) ?? null,
      })),
  }));
};

/** Legt den Vorgang über die eingefrorene Version an; prüfen, ob das PDF die Felder trägt, muss vorher. */
export const createRequest = (
  db: Queryable,
  owner: UserId,
  input: {
    fileId: string;
    version: number;
    /** Die Version, wie sie gespeichert ist, und die Kopie, auf der der Vorgang beginnt (report.ts). */
    baseSha256: string;
    currentSha256: string;
    reportPages: number;
    days: number;
    ordered: boolean;
    signers: SignerInput[];
  },
  visitor: Visitor,
  now: Date,
): RequestView => {
  const request = db
    .insert(signatureRequests)
    .values({
      fileId: input.fileId,
      createdBy: owner,
      version: input.version,
      baseSha256: input.baseSha256,
      currentSha256: input.currentSha256,
      reportPages: input.reportPages,
      createdAt: now,
      expiresAt: new Date(now.getTime() + input.days * DAY),
      ordered: input.ordered,
    })
    .returning()
    .get();
  input.signers.forEach((signer, position) => {
    const row = db
      .insert(signatureSigners)
      .values({ requestId: request.id, position, name: signer.name, email: signer.email, token: newToken() })
      .returning()
      .get();
    db.insert(signatureFields)
      .values(signer.fields.map((field, index) => ({ signerId: row.id, position: index, ...field })))
      .run();
  });
  recordEvent(db, { request, signerId: null, kind: "created", sha256: input.baseSha256, visitor }, now);
  return viewsOf(db, [request], now)[0] as RequestView;
};

/** Die Vorgänge einer Datei, neueste zuerst; nur für ihren Eigentümer. */
export const listRequests = (
  db: Queryable,
  owner: UserId,
  fileId: string,
  now: Date,
): Result<RequestView[]> => {
  const access = requireRole(db, owner, fileId, "owner");
  if (!access.ok) return access;
  const requests = db
    .select()
    .from(signatureRequests)
    .where(eq(signatureRequests.fileId, fileId))
    .orderBy(desc(signatureRequests.createdAt))
    .all();
  return ok(viewsOf(db, requests, now));
};

/** So viele Vorgänge nennt `listOwnRequests`, beendete eingerechnet; einzeln ist jeder lesbar. */
const REQUESTS_LISTED = 100;

/**
 * Die Vorgänge über alle Dateien der Person, neueste zuerst: Kontext sieht so, was noch zu verschicken und
 * wie weit es ist. Ohne die im Papierkorb, deren Links nicht gelten.
 */
export const listOwnRequests = (db: Queryable, owner: UserId, now: Date): RequestView[] => {
  const rows = db
    .select({ request: signatureRequests })
    .from(signatureRequests)
    .innerJoin(nodes, eq(nodes.id, signatureRequests.fileId))
    .where(and(eq(nodes.ownerId, owner), isNull(nodes.trashedAt)))
    .orderBy(desc(signatureRequests.createdAt))
    .limit(REQUESTS_LISTED)
    .all();
  return viewsOf(
    db,
    rows.map(({ request }) => request),
    now,
  );
};

/** Ein Vorgang für den Eigentümer seiner Datei; für alle anderen gibt es ihn nicht. */
export const findOwnRequest = (db: Queryable, owner: UserId, id: string, now: Date): Result<RequestView> => {
  const request = db.select().from(signatureRequests).where(eq(signatureRequests.id, id)).get();
  if (!request) return fail("not_found", "signing_request_not_found");
  const access = requireRole(db, owner, request.fileId, "owner");
  if (!access.ok) return fail("not_found", "signing_request_not_found");
  return ok(viewsOf(db, [request], now)[0] as RequestView);
};

/** Bricht einen offenen Vorgang ab: Kein Link gilt mehr. Ein beendeter bleibt, wie er ist. */
export const cancelRequest = (
  db: Queryable,
  owner: UserId,
  id: string,
  ip: string | null,
  now: Date,
): Result<RequestView> => {
  const found = findOwnRequest(db, owner, id, now);
  if (!found.ok) return found;
  const [cancelled] = db
    .update(signatureRequests)
    .set({ status: "cancelled", endedAt: now })
    .where(and(eq(signatureRequests.id, id), eq(signatureRequests.status, "open")))
    .returning()
    .all();
  if (cancelled) {
    const event = { request: cancelled, signerId: null, kind: "cancelled" as const };
    recordEvent(db, { ...event, sha256: cancelled.currentSha256, visitor: { ip, userId: owner } }, now);
  }
  return findOwnRequest(db, owner, id, now);
};

/** Was ein Link öffnet: die Person, ihr Vorgang, die Datei und wer angefordert hat. */
export type Signing = {
  signer: SignatureSignerRow;
  request: SignatureRequestRow;
  node: NodeRow;
  requesterName: string;
  fields: SignatureField[];
  /** Wie viele vor der Person noch unterschreiben müssen; ohne Reihenfolge immer 0. */
  waitingFor: number;
  /** Wie viele außer der Person noch unterschreiben müssen; 0: Mit ihr ist der Vorgang fertig. */
  othersPending: number;
  /** Ob der Server ihr den Link geschickt hat, statt dass ihn die anfordernde Person weitergab. */
  mailed: boolean;
};

/**
 * Ein Link, der gilt: Die Person hat noch nicht unterschrieben oder abgelehnt, der Vorgang ist offen
 * und nicht abgelaufen, die Datei liegt nicht im Papierkorb. Sonst gilt er nicht, ohne Grund.
 */
export const findSigning = (db: Queryable, token: string, now: Date): Result<Signing> => {
  const found = db
    .select({ signer: signatureSigners, request: signatureRequests, node: nodes, requesterName: user.name })
    .from(signatureSigners)
    .innerJoin(signatureRequests, eq(signatureRequests.id, signatureSigners.requestId))
    .innerJoin(nodes, eq(nodes.id, signatureRequests.fileId))
    .innerJoin(user, eq(user.id, signatureRequests.createdBy))
    .where(
      and(
        eq(signatureSigners.token, token),
        eq(signatureSigners.status, "pending"),
        eq(signatureRequests.status, "open"),
        gt(signatureRequests.expiresAt, now),
        isNull(nodes.trashedAt),
      ),
    )
    .get();
  // Für jeden Link, der nicht (mehr) gilt, dieselbe Antwort: Wer rät, erfährt nichts.
  if (!found) return fail("not_found", "signing_link_invalid");
  return ok({
    ...found,
    fields: fieldsBySigner(db, [found.signer.id]).get(found.signer.id) ?? [],
    waitingFor: found.request.ordered ? pendingIn(db, found.signer, "before") : 0,
    othersPending: pendingIn(db, found.signer, "others"),
    mailed: lastMails(db, [found.signer.id]).size > 0,
  });
};

/** Wer außer der Person oder vor ihr noch nicht unterschrieben hat (abgelehnt hätte den Vorgang beendet). */
const pendingIn = (db: Queryable, signer: SignatureSignerRow, which: "before" | "others") =>
  db
    .select({ waiting: count() })
    .from(signatureSigners)
    .where(
      and(
        eq(signatureSigners.requestId, signer.requestId),
        (which === "before" ? lt : ne)(signatureSigners.position, signer.position),
        eq(signatureSigners.status, "pending"),
      ),
    )
    .get()?.waiting ?? 0;

/**
 * Hält die Unterschrift einer Person fest, wenn der Vorgang noch auf dem Stand ist, auf dem sie
 * gesetzt wurde (`previous`): Zwei Personen zugleich schreiben so nie über die andere hinweg. Was
 * `findSigning` verlangt, gilt hier noch einmal, denn das Setzen ins PDF wartete: offen, nicht
 * abgelaufen, die Datei nicht im Papierkorb, der Reihe nach niemand mehr davor. Haben danach alle unterschrieben, ist der Vorgang fertig.
 */
export const recordSignature = (
  db: Queryable,
  {
    signing,
    previous,
    next,
    visitor,
  }: { signing: Signing; previous: string; next: string; visitor: Visitor },
  now: Date,
): Result<{ completed: boolean }> => {
  const { request, signer } = signing;
  const moved = db
    .update(signatureRequests)
    .set({ currentSha256: next })
    .where(
      and(
        eq(signatureRequests.id, request.id),
        eq(signatureRequests.status, "open"),
        eq(signatureRequests.currentSha256, previous),
        gt(signatureRequests.expiresAt, now),
        exists(
          db
            .select({ id: nodes.id })
            .from(nodes)
            .where(and(eq(nodes.id, signatureRequests.fileId), isNull(nodes.trashedAt))),
        ),
        // Der Reihe nach: niemand vor der Person, der noch offen ist (wie `waitingFor`, hier verbindlich).
        or(
          eq(signatureRequests.ordered, false),
          notExists(
            db
              .select({ id: signatureSigners.id })
              .from(signatureSigners)
              .where(
                and(
                  eq(signatureSigners.requestId, signatureRequests.id),
                  lt(signatureSigners.position, signer.position),
                  eq(signatureSigners.status, "pending"),
                ),
              ),
          ),
        ),
      ),
    )
    .returning({ id: signatureRequests.id })
    .all();
  if (moved.length !== 1) return fail("conflict", "signing_changed_meanwhile");
  const signed = db
    .update(signatureSigners)
    .set({ status: "signed", signedAt: now })
    .where(and(eq(signatureSigners.id, signer.id), eq(signatureSigners.status, "pending")))
    .returning({ id: signatureSigners.id })
    .all();
  if (signed.length !== 1) throw new Error("Die Person war nicht mehr offen, der Vorgang schon.");
  recordEvent(db, { request, signerId: signer.id, kind: "signed", sha256: previous, visitor }, now);
  const waiting = db
    .select({ id: signatureSigners.id })
    .from(signatureSigners)
    .where(and(eq(signatureSigners.requestId, request.id), eq(signatureSigners.status, "pending")))
    .get();
  if (waiting) return ok({ completed: false });
  db.update(signatureRequests)
    .set({ status: "completed", endedAt: now })
    .where(eq(signatureRequests.id, request.id))
    .run();
  return ok({ completed: true });
};

/** Lehnt ab: Die Person und mit ihr der ganze Vorgang sind beendet, kein Link gilt mehr. */
export const recordDecline = (
  db: Queryable,
  { signer, request }: Signing,
  { reason, visitor }: { reason: string | undefined; visitor: Visitor },
  now: Date,
) => {
  db.update(signatureSigners)
    .set({ status: "declined", declinedAt: now, declineReason: reason || null, declineReasonForOwner: true })
    .where(eq(signatureSigners.id, signer.id))
    .run();
  db.update(signatureRequests)
    .set({ status: "declined", endedAt: now })
    .where(eq(signatureRequests.id, request.id))
    .run();
  recordEvent(
    db,
    { request, signerId: signer.id, kind: "declined", sha256: request.currentSha256, visitor },
    now,
  );
};

/**
 * Wohin das fertige PDF gehört, frisch gelesen: Während die Unterschrift ins PDF kam, kann die Datei
 * verschoben sein oder ein anderes Konto sie übernommen haben (accounts/delete.ts).
 */
export const resultPlace = (db: Queryable, requestId: string) => {
  const place = db
    .select({ owner: signatureRequests.createdBy, name: nodes.name, parentId: nodes.parentId })
    .from(signatureRequests)
    .innerJoin(nodes, eq(nodes.id, signatureRequests.fileId))
    .where(eq(signatureRequests.id, requestId))
    .get();
  if (!place) throw new Error("Den Vorgang gibt es nicht mehr.");
  return place;
};

export const setResultFiles = (
  db: Queryable,
  requestId: string,
  files: { resultFileId: string; reportFileId: string | null },
) => db.update(signatureRequests).set(files).where(eq(signatureRequests.id, requestId)).run();
