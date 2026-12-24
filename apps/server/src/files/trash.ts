import { and, eq, lt, sql } from "drizzle-orm";
import type { Database, Queryable } from "../db/database";
import { type NodeRow, nodes } from "../db/schema";
import { fail, ok, type Result } from "../result";
import type { UserId } from "./access";

/*
 * Endgültig löschen, nur aus dem Papierkorb. Mit dem Knoten gehen über die Fremdschlüssel
 * (db/schema.ts, ON DELETE CASCADE) alles darunter, die Versionen, Bilder, Freigaben, Links und
 * Unterschriften-Vorgänge; die Bytes nimmt die nächste Blob-Sammlung mit (blob-collection.ts).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Was unter `root` schon vorher für sich in den Papierkorb kam, steht dort als eigener Eintrag und
 * bleibt: Es rückt an die Stelle von `root`, sonst löschte es der Fremdschlüssel ungefragt mit.
 */
const keepNestedEntries = (db: Queryable, root: NodeRow): void => {
  db.run(sql`
    with recursive below as (
      select id, trash_root from ${nodes} where parent_id = ${root.id}
      union all
      select n.id, n.trash_root from ${nodes} n join below b on n.parent_id = b.id where not b.trash_root
    )
    update ${nodes} set parent_id = ${root.parentId} where id in (select id from below where trash_root)`);
};

const deleteEntry = (db: Queryable, root: NodeRow): void => {
  keepNestedEntries(db, root);
  db.delete(nodes).where(eq(nodes.id, root.id)).run();
};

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
export const emptyTrash = (db: Database, user: UserId): void => {
  db.delete(nodes)
    .where(and(eq(nodes.ownerId, user), eq(nodes.trashRoot, true)))
    .run();
};

/**
 * Löscht in allen Konten, was länger als `days` Tage im Papierkorb liegt, und sagt, wie viele
 * Einträge es waren; 0 Tage: nichts (`SCHREIBZEUG_TRASH_DAYS`).
 */
export const expireTrash = (db: Database, days: number, now: Date): number => {
  if (days === 0) return 0;
  const before = new Date(now.getTime() - days * DAY_MS);
  return db.transaction((tx) => {
    const expired = and(eq(nodes.trashRoot, true), lt(nodes.trashedAt, before));
    const ids = tx.select({ id: nodes.id }).from(nodes).where(expired).all();
    for (const { id } of ids) {
      // Frisch gelesen: Ein Eintrag davor kann diesen eben an eine andere Stelle gerückt haben.
      const root = tx.select().from(nodes).where(eq(nodes.id, id)).get();
      if (root) deleteEntry(tx, root);
    }
    return ids.length;
  });
};
