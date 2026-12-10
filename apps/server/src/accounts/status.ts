import type { AccountRole, ManagedAccount } from "@schreibzeug/files-api";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import type { Database, Queryable } from "../db/database";
import { account, accountStatus, nodes, user, versions } from "../db/schema";
import { fail, ok, type Result } from "../result";
import { ACCOUNT_POLICY } from "./policy";

/** Better Auths Provider-ID für E-Mail und Passwort (api/routes/sign-up.mjs). */
const CREDENTIAL = "credential";

/** Die Rolle eines Kontos; ohne Zeile in `account_status` ein gewöhnliches. */
export const accountRoleOf = (db: Queryable, userId: string): AccountRole =>
  db.select({ role: accountStatus.role }).from(accountStatus).where(eq(accountStatus.userId, userId)).get()
    ?.role ?? "user";

export const isLocked = (db: Queryable, userId: string): boolean =>
  Boolean(
    db
      .select({ at: accountStatus.lockedAt })
      .from(accountStatus)
      .where(eq(accountStatus.userId, userId))
      .get()?.at,
  );

export const hasPassword = (db: Queryable, userId: string): boolean =>
  Boolean(
    db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL)))
      .get(),
  );

/**
 * Macht das Konto zum Admin, wenn es das älteste ist und es noch keinen Admin gibt: auf einem neuen
 * Server das erste. Dieselbe Reihenfolge wie Migration 0009 für Server, die schon Konten haben. Nach
 * dem Anlegen aufgerufen; legen zwei zugleich an, gewinnt dasselbe Konto, wer auch zuerst fragt. Ohne
 * die Frage nach einem Admin würde ein Konto derselben Millisekunde mit kleinerer Id ein zweiter.
 */
export const makeFirstAdmin = (db: Queryable, userId: string): void => {
  const anyAdmin = db
    .select({ id: accountStatus.userId })
    .from(accountStatus)
    .where(eq(accountStatus.role, "admin"))
    .limit(1)
    .get();
  if (anyAdmin) return;
  const oldest = db
    .select({ id: user.id })
    .from(user)
    .orderBy(asc(user.createdAt), asc(user.id))
    .limit(1)
    .get();
  if (oldest?.id !== userId) return;
  db.insert(accountStatus)
    .values({ userId, role: "admin" })
    .onConflictDoUpdate({ target: accountStatus.userId, set: { role: "admin" } })
    .run();
};

export const recordSignIn = (db: Queryable, userId: string, at: Date): void => {
  db.insert(accountStatus)
    .values({ userId, lastSignInAt: at })
    .onConflictDoUpdate({ target: accountStatus.userId, set: { lastSignInAt: at } })
    .run();
};

/** Admins, die nicht gesperrt sind: Nur sie können noch Konten verwalten. */
const activeAdmins = (db: Queryable): number =>
  db
    .select({ value: count() })
    .from(accountStatus)
    .where(and(eq(accountStatus.role, "admin"), isNull(accountStatus.lockedAt)))
    .get()?.value ?? 0;

const statusOf = (db: Queryable, userId: string) =>
  db.select().from(accountStatus).where(eq(accountStatus.userId, userId)).get();

export const accountExists = (db: Queryable, userId: string): boolean =>
  Boolean(db.select({ id: user.id }).from(user).where(eq(user.id, userId)).get());

/**
 * Ob die handelnde Person noch Admin ohne Sperre ist, in derselben Transaktion wie die Änderung:
 * `requireAdmin` prüfte vor dem Lesen der Anfrage, und zwei Admins könnten sich sonst zugleich
 * gegenseitig sperren, bis keiner mehr übrig ist.
 */
const stillAdmin = (db: Queryable, actor: string): boolean => {
  const status = statusOf(db, actor);
  return status?.role === "admin" && !status.lockedAt;
};

/**
 * Gibt die Admin-Rolle weiter oder nimmt sie. Der letzte Admin, der nicht gesperrt ist, behält sie:
 * sonst könnte niemand mehr Konten verwalten. Prüfen und Ändern in einer Transaktion.
 */
export const setRole = (db: Database, actor: string, target: string, role: AccountRole): Result<null> =>
  db.transaction((tx) => {
    if (!stillAdmin(tx, actor)) return fail("forbidden", "admin_only");
    if (!accountExists(tx, target)) return fail("not_found", "account_not_found");
    const before = statusOf(tx, target);
    const activeAdmin = before?.role === "admin" && !before.lockedAt;
    if (role === "user" && activeAdmin && activeAdmins(tx) <= 1) return fail("conflict", "last_admin");
    tx.insert(accountStatus)
      .values({ userId: target, role })
      .onConflictDoUpdate({ target: accountStatus.userId, set: { role } })
      .run();
    return ok(null);
  });

/**
 * Sperrt ein Konto oder gibt es frei. Sich selbst sperrt ein Admin nicht; da nur ein Admin ohne
 * Sperre sperren kann (`stillAdmin`), bleibt so immer einer übrig.
 */
export const setLocked = (db: Database, actor: string, target: string, locked: boolean, now = new Date()) =>
  db.transaction((tx): Result<null> => {
    if (!stillAdmin(tx, actor)) return fail("forbidden", "admin_only");
    if (!accountExists(tx, target)) return fail("not_found", "account_not_found");
    if (locked && target === actor) return fail("conflict", "lock_self");
    const lockedAt = locked ? now : null;
    tx.insert(accountStatus)
      .values({ userId: target, lockedAt })
      .onConflictDoUpdate({ target: accountStatus.userId, set: { lockedAt } })
      .run();
    return ok(null);
  });

type AccountRow = {
  id: string;
  name: string;
  email: string;
  role: AccountRole | null;
  locked_at: number | null;
  last_sign_in_at: number | null;
  used: number;
  has_password: number;
};

/**
 * Alle Konten für die Seite „Konten“: belegter Speicher wie in den Einstellungen (storage.ts
 * usageOf, alles zusammen), nach Namen sortiert.
 */
export const listAccounts = (db: Queryable): ManagedAccount[] =>
  db
    .all<AccountRow>(sql`
      select u.id, u.name, u.email, s.role, s.locked_at, s.last_sign_in_at,
        coalesce((select sum(v.size) from ${versions} v join ${nodes} n on n.id = v.file_id
                  where n.owner_id = u.id), 0) as used,
        exists(select 1 from ${account} a where a.user_id = u.id and a.provider_id = ${CREDENTIAL}) as has_password
      from ${user} u left join ${accountStatus} s on s.user_id = u.id
      order by lower(u.name), u.email`)
    .map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role ?? "user",
      locked: row.locked_at !== null,
      lastSignInAt: row.last_sign_in_at === null ? null : new Date(row.last_sign_in_at).toISOString(),
      usedBytes: row.used,
      canReset: !ACCOUNT_POLICY.resetLinkNeedsPassword || row.has_password === 1,
    }));
