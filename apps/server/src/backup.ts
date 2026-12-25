/**
 * Backup im laufenden Betrieb (docs/installation.md#backups), im Container:
 *
 *   bun apps/server/src/backup.ts /data/backup
 *
 * Erst eine konsistente Kopie der Datenbank (`VACUUM INTO` liest in einer Transaktion, also mit
 * dem, was im WAL steht; sqlite.org/lang_vacuum.html#vacuuminto), dann genau die Blobs, auf die
 * diese Kopie zeigt. Blobs werden nie überschrieben, und jeder Schreiber legt den Blob vor seiner
 * Zeile ab (files/store.ts, files/routes.ts, signing/flow.ts): Jeder Blob der
 * Kopie liegt schon im Datenordner. Nur die Sammlung (blob-collection.ts) kann einen davon während
 * des Kopierens entfernen, sobald seine Version ausgedünnt ist; die Schonfrist zählt ab dem
 * Speichern und schützt ihn dann nicht. Fehlt deshalb ein Blob, kommt eine neue Kopie der
 * Datenbank, die ihn nicht mehr nennt. Die Sammlung muss dafür nicht ruhen.
 *
 * Alles entsteht in einem Ordner `.<ziel>.partial-…` daneben und bekommt erst vollständig den
 * Namen des Ziels; ein vorhandenes Ziel wird nie überschrieben.
 */
import { Database as SQLite } from "bun:sqlite";
import { copyFile, mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { usedBlobs } from "./blob-collection";
import { readConfig } from "./config";
import * as schema from "./db/schema";
import { SIGNING_FILE } from "./signing/identity";

const DATABASE = "schreibzeug.db";
/**
 * Was der Server beim ersten Start selbst anlegt. Ohne auth-secret müssten sich alle neu anmelden, ohne
 * das Zertifikat signierte er mit einem neuen. Aus der Konfiguration genommen, fehlen sie hier.
 */
const SECRETS = ["auth-secret", SIGNING_FILE];
// Ein neuer Versuch scheitert nur, wenn wieder eine Sammlung in sein Fenster fällt; sie läuft alle sechs
// Stunden (main.ts).
const ATTEMPTS = 3;

/** Exit-Code 2: falsch aufgerufen, Ziel vorhanden; 1: das Backup ist fehlgeschlagen. */
export type BackupResult = { ok: true; blobs: number } | { ok: false; exitCode: 1 | 2; message: string };

export type BackupDeps = {
  dataDir: string;
  target: string;
  /** Kopiert einen Blob; für die Tests ersetzbar. */
  copyBlob?: (from: string, to: string) => Promise<void>;
};

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

const isMissing = (error: unknown) => (error as { code?: unknown }).code === "ENOENT";

const failed = (message: string): BackupResult => ({ ok: false, exitCode: 1, message });

/** Die Blobs, auf die die kopierte Datenbank zeigt. */
const blobsOf = (database: string): Set<string> => {
  const sqlite = new SQLite(database, { readonly: true });
  try {
    return usedBlobs(drizzle(sqlite, { schema }));
  } finally {
    sqlite.close();
  }
};

/** Eine konsistente Kopie der laufenden Datenbank, auch während geschrieben wird. */
const copyDatabase = async (from: string, to: string) => {
  await rm(to, { force: true });
  const sqlite = new SQLite(from, { readonly: true });
  try {
    sqlite.exec("PRAGMA busy_timeout = 5000");
    sqlite.query("VACUUM INTO ?").run(to);
  } finally {
    sqlite.close();
  }
};

/** Kopiert, was noch fehlt; gibt die Blobs zurück, die es im Datenordner nicht (mehr) gibt. */
const copyBlobs = async (
  wanted: Set<string>,
  from: string,
  to: string,
  copyBlob: NonNullable<BackupDeps["copyBlob"]>,
): Promise<string[]> => {
  const missing: string[] = [];
  for (const sha256 of wanted) {
    const path = join(sha256.slice(0, 2), sha256);
    if (await exists(join(to, path))) continue; // aus einem früheren Versuch; Blobs ändern sich nie
    await mkdir(join(to, sha256.slice(0, 2)), { recursive: true });
    try {
      await copyBlob(join(from, path), join(to, path));
    } catch (error) {
      if (!isMissing(error)) throw error;
      missing.push(sha256);
    }
  }
  return missing;
};

/** Datenbank, Blobs und Geheimnisse in den Ordner `into`; ein Fehler als Wert. */
const copyAll = async (
  dataDir: string,
  into: string,
  copyBlob: NonNullable<BackupDeps["copyBlob"]>,
): Promise<BackupResult> => {
  let missing: string[] = [];
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    await copyDatabase(join(dataDir, DATABASE), join(into, DATABASE));
    const wanted = blobsOf(join(into, DATABASE));
    missing = await copyBlobs(wanted, join(dataDir, "blobs"), join(into, "blobs"), copyBlob);
    if (missing.length === 0) {
      for (const secret of SECRETS)
        await copyFile(join(dataDir, secret), join(into, secret)).catch((error) => {
          if (!isMissing(error)) throw error;
        });
      return { ok: true, blobs: wanted.size };
    }
  }
  return failed(`Blobs the database refers to are missing from the data folder: ${missing.join(", ")}`);
};

/** Sichert `dataDir` nach `target`, das es noch nicht geben darf; nie ein halbes Backup unter `target`. */
export const backup = async ({ dataDir, target, copyBlob = copyFile }: BackupDeps): Promise<BackupResult> => {
  if (await exists(target))
    return {
      ok: false,
      exitCode: 2,
      message: `${target} exists already; a backup never overwrites anything.`,
    };
  if (!(await exists(join(dataDir, DATABASE)))) return failed(`No database in ${dataDir}.`);
  await mkdir(dirname(target), { recursive: true });
  const partial = await mkdtemp(join(dirname(target), `.${basename(target)}.partial-`));
  try {
    const result = await copyAll(dataDir, partial, copyBlob);
    // Erst vollständig unter dem Namen des Ziels; ist dort inzwischen etwas, scheitert rename.
    if (result.ok) await rename(partial, target);
    return result;
  } catch (error) {
    return failed(`Backup failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await rm(partial, { recursive: true, force: true });
  }
};

if (import.meta.main) {
  const [target] = process.argv.slice(2);
  const config = readConfig(process.env);
  if (!target) {
    console.error("Usage: bun apps/server/src/backup.ts <target>, e.g. /data/backup");
    process.exit(2);
  }
  if (!config.ok) {
    console.error(`Invalid configuration:\n${config.error}`);
    process.exit(1);
  }
  const result = await backup({ dataDir: resolve(config.value.dataDir), target: resolve(target) });
  if (!result.ok) {
    console.error(result.message);
    process.exit(result.exitCode);
  }
  console.log(`Backed up to ${resolve(target)}: the database and ${result.blobs} blobs.`);
}
