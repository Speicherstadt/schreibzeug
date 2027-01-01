import { z } from "zod";
import { prefersEnglish } from "./errors";

/**
 * Was ein Konto auf dem Server darf: „admin“ verwaltet die Konten (sperren, löschen, Rolle,
 * Link zum Zurücksetzen), „user“ nur sich selbst (docs/internals/accounts-internals.md, „Managing accounts“).
 */
export const ACCOUNT_ROLES = ["admin", "user"] as const;
export const accountRoleSchema = z.enum(ACCOUNT_ROLES);

/** Wer angemeldet ist, mit der Rolle (`GET /api/me`): Die App zeigt Admins die Konten. */
export const meSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: accountRoleSchema,
});

/** Ein Konto, wie ein Admin es in der Liste sieht (`GET /api/admin/accounts`). */
export const managedAccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: accountRoleSchema,
  locked: z.boolean(),
  lastSignInAt: z.iso.datetime({ offset: true }).nullable(),
  /** Was die eigenen Dateien belegen, alle Versionen und der Papierkorb eingeschlossen. */
  usedBytes: z.number().int().nonnegative(),
  /** Ob es für das Konto einen Link zum Zurücksetzen gibt (apps/server src/accounts/policy.ts). */
  canReset: z.boolean(),
});

export const setAccountRoleSchema = z.object({ role: accountRoleSchema });
export const setAccountLockSchema = z.object({ locked: z.boolean() });

/**
 * Was zu einem Konto gehört (`GET /api/admin/accounts/:id/contents`): Der Dialog nennt es, bevor ein
 * Admin das Konto löscht.
 */
export const accountContentsSchema = z.object({
  /** Dateien, der Papierkorb eingeschlossen. */
  files: z.number().int().nonnegative(),
  /** Davon die, in denen auch andere gespeichert haben: Beim Löschen verlieren sie ihre Arbeit mit. */
  withOthers: z.number().int().nonnegative(),
  signatureRequests: z.number().int().nonnegative(),
  /** Davon offen: Jemand könnte noch unterschreiben. */
  openSignatureRequests: z.number().int().nonnegative(),
});

/**
 * Ein Konto löschen (`POST /api/admin/accounts/:id/delete`), und wohin mit seinen Dateien: an ein
 * anderes Konto, oder endgültig weg. Dann sagt `seen`, was der Dialog genannt hat; ist es inzwischen
 * anders, löscht der Server nichts.
 */
export const deleteAccountSchema = z.object({
  files: z.discriminatedUnion("action", [
    z.object({ action: z.literal("transfer"), to: z.string().min(1).max(64) }),
    z.object({ action: z.literal("delete"), seen: accountContentsSchema }),
  ]),
});

/**
 * Der Ordner, in dem die Dateien eines gelöschten Kontos beim neuen Eigentümer liegen, in der Sprache
 * wie `copyMarkOf` (errors.ts). Ein Kontoname darf enthalten, was ein Ordnername nicht darf
 * (schemas.ts nodeNameSchema).
 */
export const transferFolderName = (person: string, acceptLanguage: string | undefined): string => {
  const allowed = person.replace(/[^\p{L}\p{M}\p{N} .,'()&@+_-]/gu, "-");
  // Nach Zeichen gekürzt, nicht nach UTF-16-Einheiten: So bleibt kein halbes übrig.
  const name = [...allowed].slice(0, 100).join("");
  return `${prefersEnglish(acceptLanguage) ? "Files of" : "Dateien von"} ${name}`.trim();
};

/**
 * Ein Link zum Zurücksetzen des Passworts, den der Admin selbst weitergibt: das Token für
 * `/reset/<token>` in der App, einmal gültig bis `expiresAt`.
 */
export const resetLinkSchema = z.object({
  token: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
});

export type AccountRole = z.infer<typeof accountRoleSchema>;
export type Me = z.infer<typeof meSchema>;
export type ManagedAccount = z.infer<typeof managedAccountSchema>;
export type AccountContents = z.infer<typeof accountContentsSchema>;
export type DeleteAccount = z.infer<typeof deleteAccountSchema>;
export type ResetLink = z.infer<typeof resetLinkSchema>;
