import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { connect } from "../src/db/database";

/** Die Migrationen bis `before` (ohne sie), wie sie eine Installation schon angewandt hat. */
export const databaseUpTo = async (dir: string, before: number) => {
  const folder = join(dir, "drizzle");
  await cp(join(import.meta.dirname, "../drizzle"), folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  await writeFile(
    journalPath,
    JSON.stringify({ ...journal, entries: journal.entries.filter((e: { idx: number }) => e.idx < before) }),
  );
  const connection = connect(join(dir, "alt.db"));
  migrate(connection.db, { migrationsFolder: folder });
  return connection;
};
