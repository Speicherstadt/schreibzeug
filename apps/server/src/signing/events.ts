import type { SignatureEvent, SignatureRequestStatus } from "@schreibzeug/files-api";
import { and, asc, count, eq, isNotNull } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { type SignatureEventRow, signatureEvents, signatureSigners } from "../db/schema";
import { mailedEvents } from "./mails";

/**
 * Das Protokoll eines Vorgangs: wer wann was tat, von welcher Adresse und mit welchem Stand des PDFs. Der
 * Prüfbericht (report.ts) entsteht daraus, ohne die Adressen.
 */

/** Von wo eine Anfrage kam: die Adresse, wenn sie gespeichert werden soll und bekannt ist, und das Konto, mit dem der Browser angemeldet ist. */
export type Visitor = { ip: string | null; userId: string | null };

type NewEvent = {
  request: { id: string; createdBy: string };
  /** Die Person, deren Link es war; null bei der anfordernden. */
  signerId: string | null;
  kind: SignatureEventRow["kind"];
  sha256: string;
  visitor: Visitor;
};

/** Hält ein Ereignis fest; dass ein Link geöffnet wurde, nur beim ersten Mal (db/schema.ts). */
export const recordEvent = (
  db: Queryable,
  { request, signerId, kind, sha256, visitor }: NewEvent,
  now: Date,
) =>
  db
    .insert(signatureEvents)
    .values({
      requestId: request.id,
      signerId,
      kind,
      at: now,
      ip: visitor.ip,
      sha256,
      byRequester: visitor.userId === request.createdBy,
    })
    .onConflictDoNothing()
    .run();

export type LoggedEvent = Pick<SignatureEventRow, "at" | "ip" | "sha256" | "byRequester"> & {
  kind: SignatureEventRow["kind"] | "mailed";
  signerName: string | null;
};

const byTime = (a: { at: Date }, b: { at: Date }) => a.at.getTime() - b.at.getTime();

export const eventsOf = (db: Queryable, requestId: string): LoggedEvent[] =>
  db
    .select({
      kind: signatureEvents.kind,
      at: signatureEvents.at,
      ip: signatureEvents.ip,
      sha256: signatureEvents.sha256,
      byRequester: signatureEvents.byRequester,
      signerName: signatureSigners.name,
    })
    .from(signatureEvents)
    .leftJoin(signatureSigners, eq(signatureSigners.id, signatureEvents.signerId))
    .where(eq(signatureEvents.requestId, requestId))
    // Eine Unterschrift trägt die Zeit, zu der sie begann, ihre Zeile entsteht erst nach dem Signieren.
    .orderBy(asc(signatureEvents.at), asc(signatureEvents.id))
    .all();

/**
 * Das Protokoll, wie es die API zeigt; ein abgelaufener Vorgang endet darin mit seiner Frist. Ohne `showIp`
 * (SCHREIBZEUG_SIGNING_LOG_IP aus) auch ohne Adressen, die aus der Zeit davor noch gespeichert sind.
 */
export const logOf = (
  db: Queryable,
  request: { id: string; expiresAt: Date; shownStatus: SignatureRequestStatus },
  showIp: boolean,
): SignatureEvent[] => {
  const logged = [...eventsOf(db, request.id), ...mailedEvents(db, request.id)]
    .sort(byTime)
    .map(({ kind, at, ip, sha256, byRequester, signerName }) => ({
      kind,
      at: at.toISOString(),
      ip: showIp ? ip : null,
      sha256,
      byRequester,
      signerName,
    }));
  if (request.shownStatus !== "expired") return logged;
  const at = request.expiresAt.toISOString();
  return [...logged, { kind: "expired", at, ip: null, sha256: null, byRequester: false, signerName: null }];
};

/** Ob von dieser Person schon eine Adresse gespeichert ist, auch wenn die Einstellung inzwischen aus ist. */
export const hasStoredIp = (db: Queryable, signerId: string): boolean =>
  db
    .select({ id: signatureEvents.id })
    .from(signatureEvents)
    .where(and(eq(signatureEvents.signerId, signerId), isNotNull(signatureEvents.ip)))
    .get() !== undefined;

/** Für das Log beim Start ohne die Einstellung: wie viele Adressen noch gespeichert sind, obwohl niemand sie sieht. */
export const hiddenIpsNote = (db: Queryable): string | null => {
  const stored = db
    .select({ ips: count(signatureEvents.ip) })
    .from(signatureEvents)
    .get()?.ips;
  return stored
    ? `The log of signature requests still holds ${stored} IP addresses from when SCHREIBZEUG_SIGNING_LOG_IP was on. They are shown to no one and go with their files.`
    : null;
};
