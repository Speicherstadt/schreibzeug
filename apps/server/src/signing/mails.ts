import { and, asc, count, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { type SignatureMailRow, signatureMails, signatureSigners } from "../db/schema";
import type { UserId } from "../files/access";
import { fail, ok, type Result } from "../result";
import type { Language } from "./letter";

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

/** Wer eine E-Mail bekommt: `due` sofort, sonst erst, wenn sie an der Reihe ist (`nextMail`). */
export type Recipient = { signerId: string; due: boolean };

/**
 * Merkt je Person eine E-Mail vor (`roomForMails` vorher) und nennt die, die gleich zu verschicken sind
 * (delivery.ts).
 */
export const planMails = (
  db: Queryable,
  sender: UserId,
  recipients: Recipient[],
  language: Language,
  now: Date,
): number[] => {
  // Was zu keinem Vorgang mehr gehört, zählte nur noch für die Grenze je Tag.
  db.delete(signatureMails)
    .where(and(isNull(signatureMails.signerId), lte(signatureMails.at, dayBefore(now))))
    .run();
  return recipients.flatMap(({ signerId, due }) => {
    const status = due ? "sending" : "planned";
    const values = { signerId, sentBy: sender, language, at: now, status } as const;
    const { id } = db.insert(signatureMails).values(values).returning({ id: signatureMails.id }).get();
    return due ? [id] : [];
  });
};

/**
 * Nach einer Unterschrift der Reihe nach: die vorgemerkte E-Mail der Person, die jetzt dran ist, wenn es eine gibt.
 * Ist die Grenze für heute erreicht, gilt sie als gescheitert, und „Erneut senden“ holt sie nach: Sonst ließen sich
 * Tag für Tag E-Mails vormerken und dann alle auf einmal verschicken.
 */
export const nextMail = (
  db: Queryable,
  requestId: string,
  now: Date,
  log?: (message: string) => void,
): number[] => {
  const next = db
    .select({ id: signatureSigners.id })
    .from(signatureSigners)
    .where(and(eq(signatureSigners.requestId, requestId), eq(signatureSigners.status, "pending")))
    .orderBy(asc(signatureSigners.position))
    .limit(1)
    .get();
  const mail =
    next &&
    db
      .select()
      .from(signatureMails)
      .where(and(eq(signatureMails.signerId, next.id), eq(signatureMails.status, "planned")))
      .get();
  if (!mail) return [];
  // In den letzten 24 Stunden vorgemerkt, zählt sie schon mit.
  const more = mail.at > dayBefore(now) ? 0 : 1;
  const fits = mail.sentBy === null || roomForMails(db, mail.sentBy, more, now).ok;
  if (!fits)
    log?.(`[signing] An email with a link did not go out: the limit of ${MAILS_PER_DAY} in 24 hours.`);
  db.update(signatureMails)
    .set(fits ? { status: "sending", at: now } : { status: "failed" })
    .where(eq(signatureMails.id, mail.id))
    .run();
  return fits ? [mail.id] : [];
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
