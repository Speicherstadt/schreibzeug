import type { AccountContents, DeleteAccount } from "@schreibzeug/files-api";
import { and, count, eq, exists, gt, ne, or, sql } from "drizzle-orm";
import type { Database, Queryable } from "../db/database";
import { nodes, signatureRequests, user, verification, versions } from "../db/schema";
import { transferFiles } from "../files/transfer";
import { deleteFilesOf } from "../files/trash";
import { fail, ok, type Result } from "../result";
import { accountExists, isLastAdmin, isLocked, stillAdmin } from "./status";

/** Was zu einem Konto gehört, für den Dialog vor dem Löschen. */
const contentsOf = (db: Queryable, userId: string, now: Date): AccountContents => {
  const own = and(eq(nodes.ownerId, userId), eq(nodes.kind, "file"));
  const byOthers = db
    .select({ id: versions.id })
    .from(versions)
    .where(
      and(eq(versions.fileId, nodes.id), or(ne(versions.authorId, userId), eq(versions.authorDeleted, true))),
    );
  const files = (which = own) => db.select({ value: count() }).from(nodes).where(which).get()?.value ?? 0;
  const requests = (open = false) =>
    db
      .select({ value: count() })
      .from(signatureRequests)
      .innerJoin(nodes, eq(nodes.id, signatureRequests.fileId))
      .where(
        open ? and(own, eq(signatureRequests.status, "open"), gt(signatureRequests.expiresAt, now)) : own,
      )
      .get()?.value ?? 0;
  return {
    files: files(),
    withOthers: files(and(own, exists(byOthers))),
    signatureRequests: requests(),
    openSignatureRequests: requests(true),
  };
};

export const accountContents = (db: Queryable, userId: string, now = new Date()): Result<AccountContents> =>
  accountExists(db, userId) ? ok(contentsOf(db, userId, now)) : fail("not_found", "account_not_found");

const sameContents = (a: AccountContents, b: AccountContents): boolean =>
  (Object.keys(a) as Array<keyof AccountContents>).every((key) => a[key] === b[key]);

export type Deletion = DeleteAccount & {
  /** Der Admin, der löscht; er darf es auch selbst sein. */
  actor: string;
  target: string;
  /** Der Ordner für die Dateien des Kontos beim neuen Eigentümer, aus dem Namen des Kontos. */
  folderName: (person: string) => string;
};

/** Die Dateien, die es danach nicht mehr gibt: Ihre offenen Sitzungen enden (sockets.ts). */
export type Deleted = { files: string[] };

const moveOrDelete = (tx: Queryable, { target, files, folderName }: Deletion, now: Date): Result<Deleted> => {
  if (files.action === "delete") {
    if (!sameContents(contentsOf(tx, target, now), files.seen)) return fail("conflict", "account_changed");
    return ok({ files: deleteFilesOf(tx, target) });
  }
  const accountOf = (id: string) => tx.select().from(user).where(eq(user.id, id)).get();
  const [from, to] = [accountOf(target), accountOf(files.to)];
  if (!from || !to || to.id === from.id || isLocked(tx, to.id)) return fail("conflict", "transfer_target");
  const moved = transferFiles(tx, target, { ...to, folderName: folderName(from.name) });
  return moved.ok ? ok({ files: [] }) : moved;
};

/**
 * Löscht ein Konto (#153) in einer Transaktion: Scheitert ein Schritt, ist nichts geändert; jede
 * Ablehnung steht vor der ersten Änderung. Mit der Zeile in `user` gehen über die Fremdschlüssel
 * (db/schema.ts, ON DELETE CASCADE) Sitzungen, Anmeldewege, Zugangsschlüssel, Rolle und Sperre, die
 * Freigaben anderer an das Konto, und was an Links und Unterschriften-Vorgängen nicht übertragen ist.
 * In `versions` bleibt, dass ein gelöschtes Konto gespeichert hat. `verification` hat keinen
 * Fremdschlüssel: Dort steht die Id im Wert, bei einem Link zum Zurücksetzen (reset-links.ts) wie bei
 * einer begonnenen Verknüpfung mit Kontext (better-auth state.mjs, `link.userId`).
 */
export const deleteAccount = (db: Database, deletion: Deletion, now = new Date()): Result<Deleted> =>
  db.transaction((tx) => {
    const { actor, target } = deletion;
    if (!stillAdmin(tx, actor)) return fail("forbidden", "admin_only");
    if (!accountExists(tx, target)) return fail("not_found", "account_not_found");
    if (isLastAdmin(tx, target)) return fail("conflict", "last_admin");
    const done = moveOrDelete(tx, deletion, now);
    if (!done.ok) return done;
    tx.update(versions).set({ authorDeleted: true }).where(eq(versions.authorId, target)).run();
    tx.delete(verification).where(sql`instr(${verification.value}, ${target}) > 0`).run();
    tx.delete(user).where(eq(user.id, target)).run();
    return done;
  });
