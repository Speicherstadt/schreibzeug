import { z } from "zod";

/**
 * Was ein Konto auf dem Server darf: „admin“ verwaltet die Konten (sperren, Rolle, Link zum
 * Zurücksetzen), „user“ nur sich selbst (docs/accounts.md, „Managing accounts“).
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
export type ResetLink = z.infer<typeof resetLinkSchema>;
