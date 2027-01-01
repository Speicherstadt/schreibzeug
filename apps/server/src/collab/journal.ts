/**
 * Das Protokoll der Sitzungen in SQLite, damit es einen Neustart des Servers übersteht (#144). Der
 * Hub schreibt jede Änderung des Protokolls in einer Transaktion mit, bevor er sie annimmt und
 * verteilt (hub.ts `apply`): Was ein Editor bekommen hat, steht in der Datenbank, und eine
 * Nachricht steht ganz darin oder gar nicht. DocsCoServer hält sein Protokoll ebenso in einer
 * Datenbank (DocsCoServer.js `saveChanges` über `sqlBase.insertChangesPromise`).
 *
 * Beim Start lädt der Hub die offenen Sitzungen wieder; niemand ist verbunden, also wartet jede auf
 * ihre Editoren, bis ihre Wartezeit abläuft (hub.ts `waitIdle`). Geladen wird höchstens
 * LOAD_BUDGET, die Sitzungen mit ungespeicherten Änderungen zuerst, darin die zuletzt geänderten; die
 * übrigen bleiben in der Datenbank, bis ihre Wartezeit abläuft, und ihre Editoren öffnen das Dokument
 * neu. Sperren schreibt der Hub nicht mit: Wer zurückkommt, meldet seine Blöcke im `auth` wieder an (session.ts `restore`).
 */
import { and, asc, eq, gt, gte, isNull, sql } from "drizzle-orm";
import type { Database, Queryable } from "../db/database";
import { collabChanges, collabSessionIds, collabSessions } from "../db/schema";
import { LOAD_BUDGET, type LoadBudget } from "./limits";
import { chooseToLoad } from "./load-choice";
import { NO_SAVE_LOCK } from "./save-lock";
import { createSession, type Issued, type Session, type StoredChange } from "./session";

/** Die letzte Sitzung einer Datei, die mit ganz gespeichertem Protokoll endete (hub.ts `ended`). */
export type Ended = { ids: Issued[]; version: number; baseVersion: number; key: string; cuts: number };

/** Eine beim Start geladene offene Sitzung; `whole`: die Kennungen, deren Kopie das ganze Protokoll hat. */
export type Restored = { session: Session; storedAt: number; whole: string[] };

/** Eine offene Sitzung, die beim Start nicht mehr ins Budget passte. */
export type Unloaded = { fileId: string; key: string };

export type Loaded = { open: Restored[]; ended: Array<Ended & { fileId: string }>; unloaded: Unloaded[] };

export type Journal = {
  /**
   * Was beim letzten Lauf offen war, offene Sitzungen bis zum Budget; beendete Sitzungen älter als
   * `maxAge` fallen weg.
   */
  load: (now: number, maxAge: number) => Loaded;
  /** Löscht eine nicht geladene Sitzung, wenn zur Datei nicht inzwischen eine neue begann. */
  discard: (unloaded: Unloaded) => void;
  /** Eine neue Sitzung ersetzt, was zur Datei mitgeschrieben war. */
  start: (session: Session, storedAt: number) => void;
  /** Schreibt, was sich von `before` zu `after` geändert hat; false: nichts geschrieben. */
  record: (before: Session, after: Session, storedAt: number) => boolean;
  /** Eine Verbindung ging, als das Protokoll `length` Änderungen hatte. */
  left: (fileId: string, sessionId: string, length: number) => void;
  /** Die Sitzung endete mit ganz gespeichertem Protokoll: Es wird gelöscht, die Kennungen bleiben. */
  end: (fileId: string, ended: Ended, now: number) => void;
  /** Die Sitzung endete ohne gespeichertes Protokoll: Alles zur Datei wird gelöscht. */
  forget: (fileId: string) => void;
};

/** Für einen Hub ohne Datenbank (die lokale App, die meisten Tests): Sitzungen leben nur im Speicher. */
export const NO_JOURNAL: Journal = {
  load: () => ({ open: [], ended: [], unloaded: [] }),
  discard: () => {},
  start: () => {},
  record: () => true,
  left: () => {},
  end: () => {},
  forget: () => {},
};

/**
 * Ab welchem Index sich `after` von `before` unterscheidet. session.ts baut das neue Protokoll
 * immer aus dem alten (`slice`, Spread), die alten Einträge sind dieselben Objekte: Meist ist es
 * ein Anhängen, das ein Blick auf den letzten alten Eintrag erkennt, ohne das Protokoll zu
 * durchlaufen; nur ein `deleteIndex` kürzt es.
 */
export const firstChanged = (before: readonly StoredChange[], after: readonly StoredChange[]): number => {
  if (after === before) return after.length;
  const n = before.length;
  if (after.length >= n && (n === 0 || after[n - 1] === before[n - 1])) return n;
  let i = 0;
  while (i < n && i < after.length && after[i] === before[i]) i++;
  return i;
};

/** Die Spalten der Sitzung, die mitgeschrieben werden. */
const rowOf = (session: Session, storedAt: number) => ({
  fileId: session.fileId,
  baseVersion: session.baseVersion,
  key: session.key,
  storedVersion: storedAt,
  savedIndex: session.savedIndex,
  cuts: session.cuts,
  nextIndexUser: session.nextIndexUser,
  editorType: session.editorType,
});

type Row = ReturnType<typeof rowOf>;

const sameRow = (a: Row | undefined, b: Row) =>
  a !== undefined && (Object.keys(b) as Array<keyof Row>).every((name) => a[name] === b[name]);

const idsOf = (db: Queryable, fileId: string) =>
  db
    .select()
    .from(collabSessionIds)
    .where(eq(collabSessionIds.fileId, fileId))
    .orderBy(asc(collabSessionIds.seq))
    .all();

const issuedOf = (rows: ReturnType<typeof idsOf>): Issued[] =>
  rows.map(({ sessionId, account, indexUser }) => ({ sessionId, account, indexUser }));

const changesOf = (db: Queryable, fileId: string): StoredChange[] =>
  db
    .select()
    .from(collabChanges)
    .where(eq(collabChanges.fileId, fileId))
    .orderBy(asc(collabChanges.idx))
    .all()
    .map(({ change, time, user, userOriginal }) => ({
      docid: fileId,
      change,
      time,
      user,
      useridoriginal: userOriginal,
    }));

/** `leftAt` einer Kopie, die Gestrichenes hält: kürzer als jedes Protokoll. */
const HOLDS_CUT = -1;

type SessionRow = typeof collabSessions.$inferSelect;

/** Wer zuletzt mit Gestrichenem ging (`HOLDS_CUT`), kommt damit nicht zurück: wie abgelehnt (save-lock.ts). */
const refusedOf = (ids: ReturnType<typeof idsOf>) => {
  const latest = new Map(ids.map((id) => [`${id.account}${id.indexUser}`, id.leftAt]));
  return Object.fromEntries([...latest].filter(([, at]) => at === HOLDS_CUT).map(([user]) => [user, 0]));
};

const restoredOf = (db: Queryable, row: SessionRow): Restored => {
  const changes = changesOf(db, row.fileId);
  const ids = idsOf(db, row.fileId);
  const issued = issuedOf(ids);
  const session: Session = {
    ...createSession(row.fileId, row.baseVersion, row.key),
    changes,
    savedIndex: Math.min(row.savedIndex, changes.length),
    cuts: row.cuts,
    // Nie unter einem vergebenen Index: sdkjs baut seine Objekt-IDs daraus (session.ts `restore`).
    nextIndexUser: Math.max(row.nextIndexUser, ...issued.map(({ indexUser }) => indexUser + 1)),
    editorType: row.editorType,
    issued,
    saveLock: { ...NO_SAVE_LOCK, refused: refusedOf(ids) },
  };
  // Beim Neustart gingen alle, die noch da waren; ganz ist auch die Kopie derer, die nach der
  // letzten Änderung gingen (hub.ts `leftSinceChange`).
  const whole = ids
    .filter(({ leftAt }) => leftAt === null || leftAt >= changes.length)
    .map(({ sessionId }) => sessionId);
  return { session, storedAt: row.storedVersion, whole };
};

/** Die beendeten Sitzungen; eine, die länger als `maxAge` zurückliegt, wird gelöscht. */
const loadEnded = (db: Queryable, rows: SessionRow[], now: number, maxAge: number): Loaded["ended"] =>
  rows.flatMap((row) => {
    if (row.endedAt === null) return [];
    // Ein Editor gibt das Wiederverbinden nach rund 90 Sekunden auf (editor-core collab.ts).
    if (now - row.endedAt.getTime() > maxAge) {
      db.delete(collabSessions).where(eq(collabSessions.fileId, row.fileId)).run();
      return [];
    }
    const { fileId, storedVersion: version, baseVersion, key, cuts } = row;
    return [{ fileId, ids: issuedOf(idsOf(db, fileId)), version, baseVersion, key, cuts }];
  });

const loadOpen = (db: Queryable, rows: SessionRow[], budget: LoadBudget) => {
  const { load, skip } = chooseToLoad(
    db,
    rows.filter((row) => row.endedAt === null),
    budget,
  );
  return {
    open: load.map((row) => restoredOf(db, row)),
    unloaded: skip.map(({ fileId, key }): Unloaded => ({ fileId, key })),
  };
};

const loadAll = (db: Queryable, now: number, maxAge: number, budget: LoadBudget): Loaded => {
  const rows = db.select().from(collabSessions).all();
  return { ...loadOpen(db, rows, budget), ended: loadEnded(db, rows, now, maxAge) };
};

/** Die Kennungen, die `after` neu vergeben hat (session.ts `issue` baut die Liste aus der alten). */
const newIds = (before: readonly Issued[], after: readonly Issued[]): Issued[] => {
  const known = new Set(before);
  return after.filter((entry) => !known.has(entry));
};

/**
 * Hängt Kennungen hinten an; eine schon vergebene rückt ans Ende (session.ts `issue`). `leftAt`
 * leer: Die Verbindung besteht.
 */
const writeIds = (db: Queryable, fileId: string, ids: readonly Issued[], leftAt: number | null = null) => {
  for (const { sessionId, account, indexUser } of ids) {
    db.delete(collabSessionIds)
      .where(and(eq(collabSessionIds.fileId, fileId), eq(collabSessionIds.sessionId, sessionId)))
      .run();
    const seq = sql`(select coalesce(max(${collabSessionIds.seq}), 0) + 1 from ${collabSessionIds} where ${collabSessionIds.fileId} = ${fileId})`;
    db.insert(collabSessionIds).values({ fileId, sessionId, account, indexUser, seq, leftAt }).run();
  }
};

/** Vorbereitet: Diese beiden laufen für jede Nachricht mit Änderungen, im heißen Pfad des Relays. */
const prepareWrites = (db: Database) => ({
  insertChange: db
    .insert(collabChanges)
    .values({
      fileId: sql.placeholder("fileId"),
      idx: sql.placeholder("idx"),
      change: sql.placeholder("change"),
      time: sql.placeholder("time"),
      user: sql.placeholder("user"),
      userOriginal: sql.placeholder("userOriginal"),
    })
    .prepare(),
  writeRow: db
    .insert(collabSessions)
    .values({
      fileId: sql.placeholder("fileId"),
      baseVersion: sql.placeholder("baseVersion"),
      key: sql.placeholder("key"),
      storedVersion: sql.placeholder("storedVersion"),
      savedIndex: sql.placeholder("savedIndex"),
      cuts: sql.placeholder("cuts"),
      nextIndexUser: sql.placeholder("nextIndexUser"),
      editorType: sql.placeholder("editorType"),
    })
    .onConflictDoUpdate({
      target: collabSessions.fileId,
      set: {
        baseVersion: sql`excluded.base_version`,
        key: sql`excluded.key`,
        storedVersion: sql`excluded.stored_version`,
        savedIndex: sql`excluded.saved_index`,
        cuts: sql`excluded.cuts`,
        nextIndexUser: sql`excluded.next_index_user`,
        editorType: sql`excluded.editor_type`,
        endedAt: null,
      },
    })
    .prepare(),
});

type Writes = ReturnType<typeof prepareWrites>;

/** Was `record` schreibt: die Zeile, das Protokoll ab `from` (vorher gekürzt, wenn `cut`), neue Kennungen. */
type Step = { row: Row; from: number; cut: boolean; changes: readonly StoredChange[]; ids: Issued[] };

const writeStep = (db: Queryable, writes: Writes, { row, from, cut, changes, ids }: Step) => {
  // Immer die Zeile der Sitzung: Ist ihr Anlegen gescheitert, legt dies sie an.
  writes.writeRow.run(row);
  if (cut) {
    const cutAway = and(eq(collabChanges.fileId, row.fileId), gte(collabChanges.idx, from));
    db.delete(collabChanges).where(cutAway).run();
    // Wer mit mehr ging, hält Gestrichenes und ist nie wieder ganz (`restoredOf`), so kurz das Protokoll auch wird.
    const holding = and(eq(collabSessionIds.fileId, row.fileId), gt(collabSessionIds.leftAt, from));
    db.update(collabSessionIds).set({ leftAt: HOLDS_CUT }).where(holding).run();
  }
  for (let idx = from; idx < changes.length; idx++) {
    const { change, time, user, useridoriginal } = changes[idx] as StoredChange;
    writes.insertChange.run({ fileId: row.fileId, idx, change, time, user, userOriginal: useridoriginal });
  }
  writeIds(db, row.fileId, ids);
};

/** Die Sitzung endete mit gespeichertem Protokoll: nur noch, was eine Wiederherstellung braucht. */
const writeEnd = (db: Queryable, fileId: string, ended: Ended, now: number) => {
  // Mit der Datei ging auch die Zeile, während die Sitzung wartete: Es gibt nichts mehr festzuhalten.
  if (!db.select().from(collabSessions).where(eq(collabSessions.fileId, fileId)).get()) return;
  db.delete(collabChanges).where(eq(collabChanges.fileId, fileId)).run();
  db.delete(collabSessionIds).where(eq(collabSessionIds.fileId, fileId)).run();
  db.update(collabSessions)
    .set({
      baseVersion: ended.baseVersion,
      key: ended.key,
      storedVersion: ended.version,
      savedIndex: 0,
      cuts: ended.cuts,
      endedAt: new Date(now),
    })
    .where(eq(collabSessions.fileId, fileId))
    .run();
  writeIds(db, fileId, ended.ids);
};

export type JournalLog = (message: string, error: unknown) => void;

export const createJournal = (
  db: Database,
  log: JournalLog = console.error,
  loadBudget: LoadBudget = LOAD_BUDGET,
): Journal => {
  const writes = prepareWrites(db);
  /** Je Datei die zuletzt geschriebene Zeile der Sitzung: Nur was sich ändert, wird geschrieben. */
  const written = new Map<string, Row>();

  /** Ein Fehler wird gemeldet und als false zurückgegeben; die Transaktion ist dann zurückgerollt. */
  const attempt = (what: string, write: () => void): boolean => {
    try {
      write();
      return true;
    } catch (error) {
      log(`Collaboration journal: ${what} failed`, error);
      return false;
    }
  };

  return {
    load: (now, maxAge) => {
      // Ein Fehler darf den Start nicht verhindern: Dann beginnt jede Sitzung neu, wie bisher.
      let loaded: Loaded = NO_JOURNAL.load(now, maxAge);
      attempt("loading", () => {
        loaded = loadAll(db, now, maxAge, loadBudget);
      });
      for (const { session, storedAt } of loaded.open) {
        written.set(session.fileId, rowOf(session, storedAt));
        // Alle sind gegangen, auch in der Datenbank: Wer nicht zurückkommt, dem fehlt, was ab jetzt
        // dazukommt, und zählte sonst nach dem nächsten Neustart wieder als ganz (`restoredOf`).
        attempt("recording the departures of a restart", () =>
          db
            .update(collabSessionIds)
            .set({ leftAt: session.changes.length })
            .where(and(eq(collabSessionIds.fileId, session.fileId), isNull(collabSessionIds.leftAt)))
            .run(),
        );
      }
      return loaded;
    },

    discard: ({ fileId, key }) => {
      attempt("discarding a session not loaded", () =>
        db
          .delete(collabSessions)
          .where(
            and(
              eq(collabSessions.fileId, fileId),
              eq(collabSessions.key, key),
              isNull(collabSessions.endedAt),
            ),
          )
          .run(),
      );
    },

    start: (session, storedAt) => {
      const row = rowOf(session, storedAt);
      written.delete(session.fileId);
      attempt("starting a session", () =>
        db.transaction((tx) => {
          tx.delete(collabSessions).where(eq(collabSessions.fileId, session.fileId)).run();
          tx.insert(collabSessions).values(row).run();
          // Geerbte Kennungen (hub.ts `sessionAfter`) sind nicht verbunden: Ihre Kopie ist die
          // Version, an der die Sitzung beginnt, ganz nur, solange keine Änderung dazukommt.
          writeIds(tx, session.fileId, session.issued, 0);
          written.set(session.fileId, row);
        }),
      );
    },

    record: (before, after, storedAt) => {
      const row = rowOf(after, storedAt);
      const from = firstChanged(before.changes, after.changes);
      const ids = after.issued === before.issued ? [] : newIds(before.issued, after.issued);
      const cut = from < before.changes.length;
      const same = !cut && from === after.changes.length && ids.length === 0;
      if (same && sameRow(written.get(after.fileId), row)) return true;
      return attempt("recording a change", () =>
        db.transaction((tx) => {
          writeStep(tx, writes, { row, from, cut, changes: after.changes, ids });
          written.set(after.fileId, row);
        }),
      );
    },

    left: (fileId, sessionId, length) => {
      attempt("recording a departure", () =>
        db
          .update(collabSessionIds)
          .set({ leftAt: length })
          .where(and(eq(collabSessionIds.fileId, fileId), eq(collabSessionIds.sessionId, sessionId)))
          .run(),
      );
    },

    end: (fileId, ended, now) => {
      written.delete(fileId);
      attempt("ending a session", () => db.transaction((tx) => writeEnd(tx, fileId, ended, now)));
    },

    forget: (fileId) => {
      written.delete(fileId);
      attempt("forgetting a session", () =>
        db.delete(collabSessions).where(eq(collabSessions.fileId, fileId)).run(),
      );
    },
  };
};
