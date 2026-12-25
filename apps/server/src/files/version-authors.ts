import type { VersionAuthor } from "@schreibzeug/files-api";
import { inArray } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { user as account, type VersionRow } from "../db/schema";
import { roleOf, type UserId } from "./access";

/** Eine Version, wie die Liste sie zeigt: mit dem, der gespeichert hat, soweit bekannt. */
export type VersionEntry = VersionRow & { author?: VersionAuthor };

/**
 * Hängt an jede Version, wer gespeichert hat. Den Namen sieht nur, wem er auch sonst begegnet:
 * die Person selbst und alle, solange das Konto die Datei noch öffnen darf (beim gemeinsamen
 * Bearbeiten steht er über dem Cursor, der Eigentümer sieht ihn unter „Teilen“). Wer keinen Zugriff
 * mehr hat, bleibt namenlos. Bei einem gelöschten Konto steht nur, dass es das nicht mehr gibt;
 * Versionen von vor Migration 0008 bleiben ohne Autor.
 */
export const withAuthors = (
  db: Queryable,
  viewer: UserId,
  fileId: string,
  rows: VersionRow[],
): VersionEntry[] => {
  const ids = [...new Set(rows.flatMap((row) => (row.authorId ? [row.authorId] : [])))];
  const visible = new Map(
    (ids.length === 0
      ? []
      : db.select({ id: account.id, name: account.name }).from(account).where(inArray(account.id, ids)).all()
    )
      .filter(({ id }) => id === viewer || roleOf(db, id, fileId) !== null)
      .map(({ id, name }) => [id, name]),
  );
  return rows.map((row) => {
    if (row.authorDeleted) return { ...row, author: { deleted: true, token: row.viaToken } };
    if (!row.authorId) return row;
    const name = visible.get(row.authorId);
    return { ...row, author: name === undefined ? { token: row.viaToken } : { name, token: row.viaToken } };
  });
};
