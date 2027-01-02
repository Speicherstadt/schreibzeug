import { eq } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { signatureMails, signatureSigners } from "../db/schema";
import type { UserId } from "../files/access";
import type { Mailer } from "../mail/mailer";
import { fail, ok, type Result } from "../result";
import { type Language, signingLetter } from "./letter";
import { planMails, roomForMails } from "./mails";
import { findOwnRequest, findSigning, type RequestView } from "./requests";

/** Der Versand vorgemerkter E-Mails (mails.ts), nachdem die Anfrage schon beantwortet ist. */

export type SigningMail = {
  send: Mailer;
  /** SCHREIBZEUG_URL; nie der Host einer Anfrage, den könnte jemand bestimmen. */
  publicUrl: string;
};

export type DeliveryDeps = {
  db: Queryable;
  /** Fehlt, wenn der Server inzwischen ohne Mailserver läuft: Was noch vorgemerkt war, geht dann nicht hinaus. */
  mail?: SigningMail | undefined;
  log: (message: string, error?: unknown) => void;
};

/** Die E-Mail zu einer vorgemerkten Zeile; null, wenn ihr Link inzwischen nicht mehr gilt. */
const letterOf = (db: Queryable, publicUrl: string, id: number) => {
  const row = db
    .select({
      to: signatureSigners.email,
      token: signatureSigners.token,
      language: signatureMails.language,
    })
    .from(signatureMails)
    .innerJoin(signatureSigners, eq(signatureSigners.id, signatureMails.signerId))
    .where(eq(signatureMails.id, id))
    .get();
  if (!row) return null;
  const signing = findSigning(db, row.token, new Date());
  if (!signing.ok) return null;
  const { requesterName, node, request } = signing.value;
  const link = `${publicUrl}/sign/${row.token}`;
  return signingLetter(
    { to: row.to, requester: requesterName, document: node.name, link, expiresAt: request.expiresAt },
    row.language,
  );
};

const deliver = async ({ db, mail, log }: DeliveryDeps, id: number): Promise<void> => {
  const letter = mail && letterOf(db, mail.publicUrl, id);
  const sent = letter ? await mail.send(letter) : { ok: false as const, reason: null };
  if (!sent.ok && sent.reason) log(`[signing] An email with a link did not go out: ${sent.reason}`);
  db.update(signatureMails)
    .set(sent.ok ? { status: "sent", at: new Date() } : { status: "failed" })
    .where(eq(signatureMails.id, id))
    .run();
};

/**
 * Übergibt E-Mails nacheinander dem Mailserver und hält fest, wie es ausging. Darauf wartet keine Antwort; ein
 * Fehler bei einer, etwa der Datenbank, hält die anderen nicht auf.
 */
export const startDelivery = async (deps: DeliveryDeps, ids: number[]): Promise<void> => {
  for (const id of ids)
    await deliver(deps, id).catch((error) => deps.log("[signing] Sending a link failed:", error));
};

/** Ein Vorgang und die E-Mails, die für ihn noch zu verschicken sind (`startDelivery`). */
export type WithMails = { request: RequestView; mails: number[] };

/**
 * Merkt für eine Person noch eine E-Mail mit demselben Link vor: nur, wenn sie schon eine hatte, also auch an der
 * Reihe ist, keine mehr unterwegs ist und sie noch unterschreiben kann. `at` ist ihre Stelle im Vorgang.
 */
export const planAgain = (
  db: Queryable,
  owner: UserId,
  { id, at, language }: { id: string; at: number; language: Language },
  now: Date,
): Result<WithMails> => {
  const found = findOwnRequest(db, owner, id, now);
  if (!found.ok) return found;
  const signer = found.value.signers[at];
  const sendable = signer?.status === "pending" && (signer.mail === "sent" || signer.mail === "failed");
  if (found.value.shownStatus !== "open" || !sendable) return fail("conflict", "signing_mail_not_now");
  const room = roomForMails(db, owner, 1, now);
  if (!room.ok) return room;
  const mails = planMails(db, owner, [{ signerId: signer.id, due: true }], language, now);
  const request = findOwnRequest(db, owner, id, now);
  return request.ok ? ok({ request: request.value, mails }) : request;
};
