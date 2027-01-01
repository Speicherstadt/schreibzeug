import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Database } from "./db/database";

const checkDataDir = async (dataDir: string): Promise<void> => {
  const path = join(dataDir, `.health-${crypto.randomUUID()}`);
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile("1");
    // Bei verzögerter Blockzuweisung kann ein voller Datenträger erst beim Sync auffallen.
    // Siehe ENOSPC in https://man7.org/linux/man-pages/man2/fsync.2.html.
    await file.sync();
  } finally {
    try {
      await file.close();
    } finally {
      await unlink(path);
    }
  }
};

export const failedHealthChecks = async (db: Database, dataDir: string) => {
  const failed: ("database" | "dataDir")[] = [];
  try {
    db.get(sql`SELECT 1 FROM sqlite_schema LIMIT 1`);
  } catch {
    failed.push("database");
  }
  try {
    await checkDataDir(dataDir);
  } catch {
    failed.push("dataDir");
  }
  return failed;
};
