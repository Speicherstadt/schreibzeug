import { and, eq, inArray, lt, type SQL, sql } from "drizzle-orm";
import type { Database, Queryable } from "../db/database";
import { type NodeRow, nodes } from "../db/schema";
import { fail, ok, type Result } from "../result";
import type { UserId } from "./access";

/*
 * Endgültig löschen, nur aus dem Papierkorb oder mit dem ganzen Konto (`deleteFilesOf`). Mit dem
 * Knoten gehen über die Fremdschlüssel (db/schema.ts, ON DELETE CASCADE) alles darunter, die Versionen,
 * Bilder, Freigaben, Links und Unterschriften-Vorgänge; die Bytes nimmt die nächste Blob-Sammlung mit (blob-collection.ts).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Löscht einen Eintrag mit allem, was mit ihm in den Papierkorb kam. Was darunter schon vorher für
 * sich hineinkam, steht dort als eigener Eintrag und bleibt: Es rückt an die Stelle von `root`,
 * sonst löschte es der Fremdschlüssel ungefragt mit. Der Rest hängt danach direkt an `root`, denn
 * einem Fremdschlüssel folgt SQLite nur 1000 Ebenen tief (SQLITE_MAX_TRIGGER_DEPTH).
 */
const deleteEntry = (db: Queryable, root: NodeRow): void => {
  db.run(sql`
    with recursive below as (
      select id, trash_root from ${nodes} where parent_id = ${root.id}
      union all
      select n.id, n.trash_root from ${nodes} n join below b on n.parent_id = b.id where not b.trash_root
    )
    update ${nodes} set parent_id = case when trash_root then ${root.parentId} else ${root.id} end
    where id in (select id from below)`);
  db.delete(nodes).where(eq(nodes.id, root.id)).run();
};

/** Löscht die Einträge des Papierkorbs, die `which` trifft, und sagt, wie viele es waren. */
const deleteEntries = (db: Queryable, which: SQL | undefined): number =>
  db.transaction((tx) => {
    const ids = tx
      .select({ id: nodes.id })
      .from(nodes)
      .where(and(eq(nodes.trashRoot, true), which))
      .all();
    for (const { id } of ids) {
      // Frisch gelesen: Ein Eintrag davor kann diesen eben an eine andere Stelle gerückt haben.
      const root = tx.select().from(nodes).where(eq(nodes.id, id)).get();
      if (root) deleteEntry(tx, root);
    }
    return ids.length;
  });

/** Löscht einen Eintrag des eigenen Papierkorbs; was nicht darin liegt, bleibt unberührt. */
export const deleteFromTrash = (db: Database, user: UserId, id: string): Result<null> =>
  db.transaction((tx) => {
    const root = tx
      .select()
      .from(nodes)
      .where(and(eq(nodes.id, id), eq(nodes.ownerId, user), eq(nodes.trashRoot, true)))
      .get();
    if (!root) return fail("not_found", "not_in_trash");
    deleteEntry(tx, root);
    return ok(null);
  });

/** Löscht alles, was im Papierkorb der Person liegt. */
export const emptyTrash = (db: Queryable, user: UserId): void => {
  deleteEntries(db, eq(nodes.ownerId, user));
};

/**
 * Löscht alle Dateien eines Kontos sofort, mit seinem Papierkorb (accounts/delete.ts), und nennt die
 * Ids der Dateien: Es legt alles hinein und leert ihn. Knoten eines anderen Kontos in seinen Ordnern
 * lässt die App nicht zu (repository.ts `ownerFor`, `updateNode`); gäbe es doch einen, kommt er in
 * dessen eigene Dateien, denn der Fremdschlüssel auf `parent_id` löschte ihn ungefragt mit.
 */
export const deleteFilesOf = (db: Queryable, owner: UserId): string[] => {
  const own = db.select({ id: nodes.id, kind: nodes.kind }).from(nodes).where(eq(nodes.ownerId, owner));
  const files = own.all().flatMap(({ id, kind }) => (kind === "file" ? [id] : []));
  db.update(nodes)
    .set({ parentId: null })
    .where(
      and(
        sql`${nodes.ownerId} is not ${owner}`,
        inArray(nodes.parentId, db.select({ id: nodes.id }).from(nodes).where(eq(nodes.ownerId, owner))),
      ),
    )
    .run();
  db.update(nodes)
    .set({ trashedAt: new Date(), trashRoot: sql`${nodes.parentId} is null` })
    .where(eq(nodes.ownerId, owner))
    .run();
  emptyTrash(db, owner);
  return files;
};

/**
 * Löscht in allen Konten, was länger als `days` Tage im Papierkorb liegt, und sagt, wie viele
 * Einträge es waren; 0 Tage: nichts (`SCHREIBZEUG_TRASH_DAYS`).
 */
export const expireTrash = (db: Database, days: number, now: Date): number =>
  days === 0 ? 0 : deleteEntries(db, lt(nodes.trashedAt, new Date(now.getTime() - days * DAY_MS)));
