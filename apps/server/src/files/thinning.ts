import { and, eq, inArray } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { nodes, versions } from "../db/schema";
import type { Result } from "../result";

/** How many versions a file keeps: thinned out with age (the default), or every one of them. */
export type VersionPolicy = "thin" | "all";

export type VersionStamp = { number: number; createdAt: Date; kept: boolean };

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * The steps by age, as Google Docs and Nextcloud thin their histories: every save of the last day,
 * then the newest one per hour up to a month, per day up to a year, per week after that.
 */
const STEPS: readonly { upTo: number; slot: number }[] = [
  { upTo: DAY, slot: 0 },
  { upTo: 30 * DAY, slot: HOUR },
  { upTo: 365 * DAY, slot: DAY },
  { upTo: Number.POSITIVE_INFINITY, slot: WEEK },
];

/** The step a version falls into and its slot there; null: young enough to stay as it is. */
const slotOf = (createdAt: Date, now: Date): string | null => {
  const age = now.getTime() - createdAt.getTime();
  const step = STEPS.findIndex(({ upTo }) => age < upTo);
  const { slot } = STEPS[step] ?? { slot: WEEK };
  return slot === 0 ? null : `${step}:${Math.floor(createdAt.getTime() / slot)}`;
};

/**
 * The numbers of the versions to drop, newest first: in every slot all but the newest. The newest
 * version of the file, the versions someone chose to keep and the `protectedNumbers` always stay.
 */
export const versionsToThin = (
  stamps: readonly VersionStamp[],
  now: Date,
  protectedNumbers: readonly number[] = [],
): number[] => {
  const newest = Math.max(...stamps.map((stamp) => stamp.number));
  const taken = new Set<string>();
  return [...stamps]
    .sort((a, b) => b.number - a.number)
    .filter((stamp) => {
      const slot = slotOf(stamp.createdAt, now);
      if (slot === null) return false;
      // The newest, a kept and a protected version stay and stand for their slot.
      const stays =
        stamp.kept || stamp.number === newest || protectedNumbers.includes(stamp.number) || !taken.has(slot);
      taken.add(slot);
      return !stays;
    })
    .map((stamp) => stamp.number);
};

/**
 * Drops the file's versions that `versionsToThin` names. Their bytes stay in the blob store until
 * the next collection (blob-collection.ts), which removes them once nothing refers to them.
 * `sessionBase`: die Version, an der die offene Sitzung der Datei begann. Wer beitritt, lädt sie
 * (docs/internals/collaboration-saving.md), also bleibt sie, solange die Sitzung lebt (#142).
 */
const thinVersions = (db: Queryable, fileId: string, now: Date, sessionBase: number | undefined): number[] =>
  db.transaction((tx) => {
    const file = tx.select({ version: nodes.version }).from(nodes).where(eq(nodes.id, fileId)).get();
    if (!file?.version) return [];
    const stamps = tx
      .select({ number: versions.number, createdAt: versions.createdAt, kept: versions.kept })
      .from(versions)
      .where(eq(versions.fileId, fileId))
      .all();
    const protectedNumbers = sessionBase === undefined ? [file.version] : [file.version, sessionBase];
    const drop = versionsToThin(stamps, now, protectedNumbers);
    if (drop.length)
      tx.delete(versions)
        .where(and(eq(versions.fileId, fileId), inArray(versions.number, drop)))
        .run();
    return drop;
  });

/** After a new version: the older ones of the file thinned out, unless every one is kept. */
export const thinAfterSave =
  ({
    db,
    versionPolicy,
    baseVersion,
  }: {
    db: Queryable;
    versionPolicy: VersionPolicy;
    baseVersion: (fileId: string) => number | undefined;
  }) =>
  <T extends { node: { id: string } }>(result: Result<T>): Result<T> => {
    if (result.ok && versionPolicy === "thin") {
      const { id } = result.value.node;
      thinVersions(db, id, new Date(), baseVersion(id));
    }
    return result;
  };

/**
 * Ob es eine Version noch gibt: Die, an der eine Sitzung begann, kann fehlen, wenn die Ausdünnung die
 * Sitzung nicht kannte (docs/internals/collaboration-saving.md, „Restarting the server“).
 */
export const hasVersion =
  (db: Queryable) =>
  (fileId: string, number: number): boolean =>
    db
      .select({ number: versions.number })
      .from(versions)
      .where(and(eq(versions.fileId, fileId), eq(versions.number, number)))
      .get() !== undefined;
