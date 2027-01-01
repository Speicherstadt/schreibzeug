import { and, asc, count, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { type SignatureMailRow, signatureMails, signatureSigners } from "../db/schema";
import type { UserId } from "../files/access";
import { fail, ok, type Result } from "../result";

/**
 * Die E-Mails mit den Links (#751). Jede ist eine Zeile in `signature_mails`; daraus folgt dreierlei: ob der Link
 * einer Person verschickt wird und deshalb niemandem sonst gezeigt werden darf, wie es um den Versand steht, und wie
 * viele ein Konto heute schon verschickt hat.
 */

/** So viele E-Mails verschickt ein Konto in 24 Stunden, auch erneut gesendete und gescheiterte. */
export const MAILS_PER_DAY = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const dayBefore = (now: Date) => new Date(now.getTime() - DAY_MS);

/**
 * Ob das Konto noch so viele verschicken darf. Die Zahl steht in der Datenbank, übersteht also einen Neustart, und
 * überlebt auch die Datei: Sonst gäbe Löschen neue frei.
 */
export const roomForMails = (db: Queryable, sender: UserId, mails: number, now: Date): Result<null> => {
  const today = db
    .select({ mails: count() })
    .from(signatureMails)
    .where(and(eq(signatureMails.sentBy, sender), gt(signatureMails.at, dayBefore(now))))
    .get();
  return (today?.mails ?? 0) + mails > MAILS_PER_DAY
    ? fail("too_many_requests", "signing_mail_limit")
    : ok(null);
};

/** Merkt je Person eine E-Mail vor (`roomForMails` vorher); verschickt wird sie danach (delivery.ts). */
export const planMails = (db: Queryable, sender: UserId, signerIds: string[], now: Date): number[] => {
  // Was zu keinem Vorgang mehr gehört, zählte nur noch für die Grenze je Tag.
  db.delete(signatureMails)
    .where(and(isNull(signatureMails.signerId), lte(signatureMails.at, dayBefore(now))))
    .run();
  return signerIds.map(
    (signerId) =>
      db
        .insert(signatureMails)
        .values({ signerId, sentBy: sender, at: now })
        .returning({ id: signatureMails.id })
        .get().id,
  );
};

/** Je Person ihre letzte E-Mail; wer keine bekommt, fehlt. */
export const lastMails = (db: Queryable, signerIds: string[]): Map<string, SignatureMailRow["status"]> =>
  new Map(
    signerIds.length === 0
      ? []
      : db
          .select({ signerId: signatureSigners.id, status: signatureMails.status })
          .from(signatureMails)
          .innerJoin(signatureSigners, eq(signatureSigners.id, signatureMails.signerId))
          .where(inArray(signatureMails.signerId, signerIds))
          .orderBy(asc(signatureMails.id))
          .all()
          .map(({ signerId, status }) => [signerId, status]),
  );

/** Ob der Server für den Vorgang Links verschickt, gleich, wie es ausging. */
export const sendsLinks = (db: Queryable, requestId: string): boolean =>
  db
    .select({ id: signatureMails.id })
    .from(signatureMails)
    .innerJoin(signatureSigners, eq(signatureSigners.id, signatureMails.signerId))
    .where(eq(signatureSigners.requestId, requestId))
    .get() !== undefined;

/** Wann der Mailserver welche E-Mail annahm, für Protokoll und Prüfbericht. */
export const mailedEvents = (db: Queryable, requestId: string) =>
  db
    .select({ at: signatureMails.at, signerId: signatureSigners.id, signerName: signatureSigners.name })
    .from(signatureMails)
    .innerJoin(signatureSigners, eq(signatureSigners.id, signatureMails.signerId))
    .where(and(eq(signatureSigners.requestId, requestId), eq(signatureMails.status, "sent")))
    .orderBy(asc(signatureMails.id))
    .all()
    .map((mail) => ({ ...mail, kind: "mailed" as const, ip: null, sha256: null, byRequester: false }));

/** Nach einem Neustart: Was unterwegs war, ist es nicht mehr, und ob es ankam, weiß niemand. */
export const failInterruptedMails = (db: Queryable) =>
  db.update(signatureMails).set({ status: "failed" }).where(eq(signatureMails.status, "sending")).run();
