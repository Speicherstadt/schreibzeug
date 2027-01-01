import { knownLength } from "./joining";
import { cutLog } from "./saved-log";
import type { Session, StoredChange } from "./session";

export type Struck = Pick<StoredChange, "user" | "time">;

/** Ob eine Kopie, die bis `seen` hörte, eine fremde Änderung hält, die inzwischen gestrichen ist. */
export const holdsStruck = ({ struck = [] }: Session, id: string, seen: number): boolean =>
  struck.some(({ user, time }) => user !== id && seen >= time);

/**
 * Das Protokoll gekürzt (saved-log.ts `cutLog`); gemerkt wird, was davon zuerst kam. Zwei Einträge
 * reichen `restore` für jede Kennung: Ist der früheste ihr eigener, zählt der früheste von jemand anderem.
 */
export const strike = (session: Session, deleteIndex: unknown): Session => {
  const cut = cutLog(session, deleteIndex);
  if (cut === session) return session;
  const dropped = session.changes.slice(cut.changes.length).map(({ user, time }): Struck => ({ user, time }));
  const byTime = [...(session.struck ?? []), ...dropped].sort((a, b) => a.time - b.time);
  const [first] = byTime;
  const other = byTime.find(({ user }) => user !== first?.user);
  return { ...cut, struck: byTime.filter((entry) => entry === first || entry === other) };
};

/**
 * Wer außer `saver` bearbeitet und hat, was eine Kürzung bei `at` streicht: Er kam zurück, während sie
 * unterwegs war, und seine Engine übergeht sie (word/api.js onChangesIndex).
 */
export const holdersOf = ({ participants, overdue, changes }: Session, saver: string, at: number) =>
  participants.filter(({ view, id, connectionId }) => {
    if (view || id === saver) return false;
    const late = overdue.find((entry) => entry.connectionId === connectionId);
    return (late ? knownLength(changes, late, id) : changes.length) > at;
  });
