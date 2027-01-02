import { Database as SQLite } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "./schema";

export type Database = ReturnType<typeof drizzle<typeof schema>>;

/**
 * A transaction or the database itself: repository functions accept either. bun:sqlite is
 * synchronous, and so are its transactions (drizzle-orm/bun-sqlite session.js): what runs in one
 * must not await anything.
 */
export type Queryable = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type Connection = { db: Database; close: () => void };

/**
 * Opens the SQLite file, creating it and its folder if needed. WAL lets reads go on while one
 * write runs; SQLite checks foreign keys only when asked to. Deleted rows are overwritten
 * (`secure_delete`): otherwise their pages are only freed, and a discarded collaboration log or a
 * deleted file's log stays readable in the file and in any backup that copies it as it is.
 * Closing empties the WAL, which still holds the old pages: statements kept prepared (the
 * collaboration journal's) would otherwise leave the connection open past `close`, and its WAL
 * on disk.
 */
export const connect = (path: string): Connection => {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const sqlite = new SQLite(path, { create: true, strict: true });
  // The timeout first: switching to WAL already needs the lock, which a server that is just stopping may still hold.
  sqlite.exec(
    "PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;",
  );
  let open = true;
  const close = () => {
    // Beim Herunterfahren zählt die Zeit (shutdown.ts): auf jemanden, der noch liest (backup.ts), nur kurz warten.
    if (open) sqlite.exec("PRAGMA busy_timeout = 1000; PRAGMA wal_checkpoint(TRUNCATE);");
    open = false;
    sqlite.close();
  };
  return { db: drizzle(sqlite, { schema }), close };
};

const migrationsFolder = resolve(import.meta.dirname, "../../drizzle");

/** Brings the schema up to date; drizzle records applied migrations in its own table. */
export const migrateDatabase = (db: Database): void => migrate(db, { migrationsFolder });
