/** Welche mitgeschriebenen Sitzungen der Hub beim Start ins Budget nimmt (journal.ts `load`). */
import { sql } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { collabChanges } from "../db/schema";
import type { LoadBudget } from "./limits";

/**
 * Je Datei mit Protokoll seine Größe und die Zeit seiner letzten Änderung, ohne die Änderungen zu
 * laden. Bytes in UTF-8, nie weniger als LOG_LIMITS: `length()` zählt ein Emoji einmal, UTF-16 zweimal.
 */
const sizesOf = (db: Queryable) =>
  new Map(
    db
      .select({
        fileId: collabChanges.fileId,
        changes: sql<number>`count(*)`,
        bytes: sql<number>`sum(length(cast(${collabChanges.change} as blob)))`,
        latest: sql<number>`max(${collabChanges.time})`,
      })
      .from(collabChanges)
      .groupBy(collabChanges.fileId)
      .all()
      .map((size) => [size.fileId, size]),
  );

/**
 * Die mit Ungespeichertem zuerst, darin die zuletzt geänderten, solange sie ins Budget passen; eine,
 * die nicht mehr passt, wird übersprungen, damit ein übergroßes Protokoll die anderen nicht aufhält.
 */
export const chooseToLoad = <Row extends { fileId: string; savedIndex: number }>(
  db: Queryable,
  rows: readonly Row[],
  budget: LoadBudget,
): { load: Row[]; skip: Row[] } => {
  const sizes = sizesOf(db);
  const candidates = rows
    .map((row) => ({ row, changes: 0, bytes: 0, latest: 0, ...sizes.get(row.fileId) }))
    .map((size) => ({ ...size, unsaved: size.changes > size.row.savedIndex }))
    .sort(
      (a, b) =>
        Number(b.unsaved) - Number(a.unsaved) ||
        b.latest - a.latest ||
        a.row.fileId.localeCompare(b.row.fileId),
    );
  const load: Row[] = [];
  const skip: Row[] = [];
  const used = { changes: 0, bytes: 0 };
  for (const { row, changes, bytes } of candidates) {
    if (used.changes + changes > budget.changes || used.bytes + bytes > budget.bytes) {
      skip.push(row);
      continue;
    }
    used.changes += changes;
    used.bytes += bytes;
    load.push(row);
  }
  return { load, skip };
};
