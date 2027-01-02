import { constants, copyFile, lstat, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { sha256Of } from "@schreibzeug/server/blobs";
import { fail, ok, type Result } from "@schreibzeug/server/result";
import { attempt, isBusy, isDenied, isGone } from "./disk-errors";
import { PRIVATE, takeRightsOf } from "./file-rights";

/** A hidden name in `folder` for content that is not complete yet. */
const temporaryIn = (folder: string) => join(folder, `.~schreibzeug-${crypto.randomUUID()}`);

/** Where nothing may be deleted it stays, hidden from the list; the failure before it is what counts. */
const discard = (path: string): Promise<void> =>
  rm(path, { force: true }).catch((error: unknown) => console.error("[local]", error));

/** Tried on the disk, as Windows does not tell the rights to a folder (fs `access`). */
const canWriteIn = async (folder: string): Promise<boolean> => {
  const temporary = temporaryIn(folder);
  const tried = await attempt(writeFile(temporary, ""), "folder_read_only").catch(() => null);
  if (tried?.ok) await discard(temporary);
  return tried === null || tried.ok;
};

/** `rename`, with false when the system refuses it. */
const renamed = (from: string, to: string): Promise<boolean> =>
  rename(from, to).then(
    () => true,
    (error: unknown) => {
      if (isDenied(error) || isBusy(error)) return false;
      throw error;
    },
  );

/** Renames, or says whether the folders cannot be changed or only what is in them. */
export const move = async (from: string, to: string): Promise<Result<null>> => {
  if (await renamed(from, to)) return ok(null);
  const folders = [...new Set([dirname(from), dirname(to)])];
  const writable = (await Promise.all(folders.map(canWriteIn))).every(Boolean);
  return fail("forbidden", writable ? "entry_locked" : "folder_read_only");
};

/** Writes `bytes` to a new file, with the rights of the one it will replace, if any. */
const writeInPlaceOf = async (old: string, path: string, bytes: Uint8Array): Promise<void> => {
  const replaced = await stat(old).catch((error: unknown) => {
    if (isGone(error)) return null;
    throw error;
  });
  if (!replaced) return writeFile(path, bytes);
  await writeFile(path, bytes, { mode: PRIVATE });
  await takeRightsOf(path, replaced).catch((error: unknown) => console.error("[local]", error));
};

/** Writes under a hidden name first, which takes the real one once the file is whole. */
export const writeWhole = async (target: string, bytes: Uint8Array): Promise<Result<null>> => {
  const temporary = temporaryIn(dirname(target));
  try {
    const written = await attempt(writeInPlaceOf(target, temporary, bytes), "folder_read_only");
    if (written.ok && (await renamed(temporary, target))) return ok(null);
    // A network drive may refuse only once the file is there.
    await discard(temporary);
    // If the folder took the temporary file, it is about the one to be replaced.
    return written.ok ? fail("forbidden", "entry_locked") : written;
  } catch (error) {
    await discard(temporary);
    throw error;
  }
};

/** Whether the file may be read, as a failed copy does not say which of the two files it is about. */
const readable = (path: string): Promise<Result<void>> =>
  attempt(
    open(path, "r").then((file) => file.close()),
    "file_unreadable",
  );

/**
 * Copies to a name that is free, and leaves no half file. Not by way of a hidden name: on macOS a copy is locked like
 * its original (chflags(2), `UF_IMMUTABLE`) and could not be renamed.
 */
export const copyWhole = async (from: string, to: string): Promise<Result<null>> => {
  const source = await readable(from);
  if (!source.ok) return source;
  const copied = await attempt(copyFile(from, to, constants.COPYFILE_EXCL), "folder_read_only").catch(
    async (error: unknown) => {
      // With EEXIST the file there is someone else's.
      const isTaken = error instanceof Error && "code" in error && error.code === "EEXIST";
      if (isTaken) return fail("name_taken", "name_taken");
      await discard(to);
      throw error;
    },
  );
  if (copied.ok) return ok(null);
  if (copied.error.kind !== "name_taken") await discard(to);
  return copied;
};

/** With `over`, only while the file is still those bytes (their SHA-256). */
export const overwrite = async (
  target: string,
  bytes: Uint8Array,
  over: string | null,
): Promise<Result<null>> => {
  const stored = over === null ? null : await attempt(readFile(target), "file_unreadable");
  if (stored && !stored.ok) return stored;
  if (stored && sha256Of(stored.value) !== over) return fail("conflict", "changed_since");
  return writeWhole(target, bytes);
};

/** Whether nothing can be asked about any of them: the names in their folder can be read, but no more. */
export const allClosed = async (paths: string[]): Promise<boolean> => {
  const closed = await Promise.all(paths.map((path) => lstat(path).then(() => false, isDenied)));
  return closed.length > 0 && closed.every(Boolean);
};
