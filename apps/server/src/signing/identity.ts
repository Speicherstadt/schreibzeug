import { randomUUID } from "node:crypto";
import { constants, copyFile, link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { makeSelfSigned, readIdentity, type SigningIdentity } from "@schreibzeug/pdf-sign";
import type { SigningConfig } from "../config";

/**
 * Womit der Server nach jeder Unterschrift signiert (#81): die PKCS#12-Datei aus der Konfiguration,
 * sonst ein selbst signiertes Zertifikat, das er beim ersten Start im Datenordner anlegt, nur für ihn
 * lesbar, wie `auth-secret` (auth/secret.ts). Taugt eine Datei nicht, startet der Server nicht: Mit
 * einem anderen Zertifikat weiterzumachen fiele erst in den fertigen PDFs auf.
 */

export const SIGNING_FILE = "signing-certificate.p12";

/** Steht als Unterzeichner in jedem PDF, das dieser Server signiert. */
const NAME = "Schreibzeug";

/** Das Zertifikat im Datenordner hat kein Passwort; es schützt die Datei wie `auth-secret` ihr Modus. */
const NO_PASSWORD = "";

type Loaded = { ok: true; value: SigningIdentity } | { ok: false; error: string };

const codeOf = (error: unknown): string => String((error as { code?: unknown }).code ?? "unknown error");

const loadConfigured = async ({ p12, password }: SigningConfig): Promise<Loaded> => {
  const bytes = await readFile(p12).catch((error: unknown) => codeOf(error));
  if (typeof bytes === "string")
    return { ok: false, error: `SCHREIBZEUG_SIGNING_P12 cannot be read (${bytes}).` };
  const read = await readIdentity(new Uint8Array(bytes), password);
  if (read.ok) return read;
  return {
    ok: false,
    error:
      read.code === "wrong_password"
        ? "SCHREIBZEUG_SIGNING_PASSWORD does not open the file SCHREIBZEUG_SIGNING_P12 names. Characters beyond ASCII can fail even in the right password; export the file again with another one."
        : `SCHREIBZEUG_SIGNING_P12 has to be a PKCS#12 file with an RSA key and its certificate (${read.code}).`,
  };
};

/** Kopiert, ohne zu überschreiben. Ist die Platte voll, ließe `copyFile` von Bun einen Teil liegen. */
const copyWhole = async (from: string, to: string): Promise<void> => {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
  } catch (error) {
    // Bei EEXIST gehört die Datei einem anderen Server.
    if (codeOf(error) !== "EEXIST") await rm(to, { force: true });
    throw error;
  }
};

/**
 * Legt die Datei an, wenn es sie noch nicht gibt, und nur ganz: erst unter einem anderen Namen
 * geschrieben, dann verlinkt. So bleibt nach einem Absturz oder bei voller Platte kein halbes Zertifikat
 * liegen, und ein zweiter Server, der zugleich startet, liest nie eins. `link` überschreibt nichts, anders
 * als `rename`; wo das Dateisystem keine Links kennt, wird kopiert.
 */
const createWhole = async (file: string, bytes: Uint8Array): Promise<void> => {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
    await link(temporary, file).catch(() => copyWhole(temporary, file));
  } finally {
    await rm(temporary, { force: true });
  }
};

const readOrMake = async (file: string, now: Date): Promise<Uint8Array> => {
  try {
    return new Uint8Array(await readFile(file));
  } catch (error) {
    if (codeOf(error) !== "ENOENT") throw error;
  }
  const made = makeSelfSigned(NAME, NO_PASSWORD, now);
  await mkdir(dirname(file), { recursive: true });
  try {
    await createWhole(file, made);
    return made;
  } catch (error) {
    if (codeOf(error) !== "EEXIST") throw error;
    // Ein zweiter Server war im selben Augenblick schneller; beide nehmen seins.
    return new Uint8Array(await readFile(file));
  }
};

export const loadSigningIdentity = async (
  configured: SigningConfig | undefined,
  dataDir: string,
  now: Date,
): Promise<Loaded> => {
  if (configured) return loadConfigured(configured);
  const bytes = await readOrMake(join(dataDir, SIGNING_FILE), now).catch((error: unknown) => codeOf(error));
  if (typeof bytes === "string")
    return { ok: false, error: `${SIGNING_FILE} in the data folder cannot be read or made (${bytes}).` };
  const read = await readIdentity(bytes, NO_PASSWORD);
  if (read.ok) return read;
  return {
    ok: false,
    error: `${SIGNING_FILE} in the data folder cannot be read (${read.code}). Restore it from a backup, or delete it and the server makes a new one.`,
  };
};
