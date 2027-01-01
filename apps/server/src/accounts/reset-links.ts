import { createHash, randomBytes } from "node:crypto";
import type { ResetLink } from "@schreibzeug/files-api";
import { and, eq, like } from "drizzle-orm";
import type { Database } from "../db/database";
import { verification } from "../db/schema";
import { fail, ok, type Result } from "../result";
import { ACCOUNT_POLICY } from "./policy";
import { accountExists, hasPassword } from "./status";

/**
 * Better Auths Kennung eines Tokens zum Zurücksetzen in `verification` (api/routes/password.mjs
 * resetPassword: `reset-password:${token}`); `POST /api/auth/reset-password` löst es ein, einmal.
 */
export const RESET_PREFIX = "reset-password:";

/**
 * Das Präfix der gespeicherten Kennung. Es darf nicht mit `reset-password:` beginnen: Findet Better
 * Auth den Hash nicht, sucht es auch unter der Kennung, wie sie kam (db/internal-adapter.mjs
 * findVerificationValue, consumeVerificationValue). Mit demselben Präfix wäre der gespeicherte Wert
 * selbst ein gültiges Token.
 */
const STORED_PREFIX = "reset-password-sha256:";

/**
 * Wie Better Auth die Kennung speichert (`verification.storeIdentifier`, auth.ts): als SHA-256 des
 * Tokens, damit niemand mit Lesezugriff auf die Datenbank Passwörter zurücksetzen kann. Das Präfix
 * bleibt lesbar, damit ein neuer Link die älteren desselben Kontos findet.
 */
export const hashResetIdentifier = async (identifier: string): Promise<string> =>
  STORED_PREFIX + createHash("sha256").update(identifier).digest("hex");

/** Legt Better Auth eine Kennung an (internalAdapter.createVerificationValue, mit storeIdentifier). */
export type StoreVerification = (entry: {
  identifier: string;
  value: string;
  expiresAt: Date;
}) => Promise<unknown>;

/**
 * Ein Link zum Zurücksetzen, den der Admin selbst weitergibt (#153): Er gilt einmal und
 * `ACCOUNT_POLICY.resetLinkHours` lang, und er beendet die Links, die vorher für das Konto galten.
 */
export const createResetLink = async (
  db: Database,
  store: StoreVerification,
  userId: string,
  now = new Date(),
): Promise<Result<ResetLink>> => {
  if (!accountExists(db, userId)) return fail("not_found", "account_not_found");
  if (ACCOUNT_POLICY.resetLinkNeedsPassword && !hasPassword(db, userId))
    return fail("conflict", "no_password");
  db.delete(verification)
    .where(and(like(verification.identifier, `${STORED_PREFIX}%`), eq(verification.value, userId)))
    .run();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + ACCOUNT_POLICY.resetLinkHours * 3_600_000);
  await store({ identifier: `${RESET_PREFIX}${token}`, value: userId, expiresAt });
  return ok({ token, expiresAt: expiresAt.toISOString() });
};
