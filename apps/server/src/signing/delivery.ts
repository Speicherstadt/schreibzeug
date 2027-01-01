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

type DeliveryDeps = { db: Queryable; mail: SigningMail; log: (message: string, error?: unknown) => void };

/** Die E-Mail zu einer vorgemerkten Zeile; null, wenn ihr Link inzwischen nicht mehr gilt. */
const letterOf = ({ db, mail }: DeliveryDeps, id: number, language: Language) => {
  const row = db
    .select({ to: signatureSigners.email, token: signatureSigners.token })
    .from(signatureMails)
    .innerJoin(signatureSigners, eq(signatureSigners.id, signatureMails.signerId))
    .where(eq(signatureMails.id, id))
    .get();
  const signing = row && findSigning(db, row.token, new Date());
  if (!signing?.ok) return null;
  const { requesterName, node, request } = signing.value;
  const link = `${mail.publicUrl}/sign/${row?.token}`;
  return signingLetter(
    { to: row?.to ?? "", requester: requesterName, document: node.name, link, expiresAt: request.expiresAt },
    language,
  );
};

/** Übergibt vorgemerkte E-Mails nacheinander dem Mailserver und hält fest, wie es ausging. */
export const deliverMails = async (deps: DeliveryDeps, ids: number[], language: Language): Promise<void> => {
  for (const id of ids) {
    const letter = letterOf(deps, id, language);
    const sent = letter ? await deps.mail.send(letter) : { ok: false as const, reason: null };
    if (!sent.ok && sent.reason) deps.log(`[signing] An email with a link did not go out: ${sent.reason}`);
    deps.db
      .update(signatureMails)
      .set({ status: sent.ok ? "sent" : "failed", ...(sent.ok ? { at: new Date() } : {}) })
      .where(eq(signatureMails.id, id))
      .run();
  }
};

/** Ein Vorgang und die E-Mails, die für ihn noch zu verschicken sind (`deliverMails`). */
export type WithMails = { request: RequestView; mails: number[] };

/**
 * Merkt für eine Person noch eine E-Mail mit demselben Link vor: nur, wenn sie schon eine hatte, keine mehr
 * unterwegs ist und sie noch unterschreiben kann. `at` ist ihre Stelle im Vorgang.
 */
export const planAgain = (
  db: Queryable,
  owner: UserId,
  { id, at }: { id: string; at: number },
  now: Date,
): Result<WithMails> => {
  const found = findOwnRequest(db, owner, id, now);
  if (!found.ok) return found;
  const signer = found.value.signers[at];
  const sendable = signer?.status === "pending" && (signer.mail === "sent" || signer.mail === "failed");
  if (found.value.shownStatus !== "open" || !sendable) return fail("conflict", "signing_mail_not_now");
  const room = roomForMails(db, owner, 1, now);
  if (!room.ok) return room;
  const mails = planMails(db, owner, [signer.id], now);
  const request = findOwnRequest(db, owner, id, now);
  return request.ok ? ok({ request: request.value, mails }) : request;
};
