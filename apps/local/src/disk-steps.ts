import { open, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ApiErrorCode } from "@schreibzeug/files-api";
import { fail, ok, type Result } from "@schreibzeug/server/result";

/** What the system refuses on a disk (errno(3), on Windows as libuv maps it), in the words of the files API. */
const among =
  (...codes: string[]) =>
  (error: unknown): boolean =>
    error instanceof Error && "code" in error && codes.includes(String(error.code));

/** No rights, or a drive that is read-only. */
const isDenied = among("EACCES", "EPERM", "EROFS");
/** Another program has it open; only Windows refuses that, for some steps with EPERM. */
const isBusy = among("EBUSY");
/** The drive is full, or the person's share of it. */
export const isFull = among("ENOSPC", "EDQUOT");
/** It is gone, or no longer a folder. */
export const isGone = among("ENOENT", "ENOTDIR");

/** One step on the disk, with `denied` as the failure when the rights are missing. Anything else still throws. */
export const attempt = <T>(step: Promise<T>, denied: ApiErrorCode): Promise<Result<T>> =>
  step.then(ok<T>, (error: unknown) => {
    if (isDenied(error)) return fail("forbidden", denied);
    throw error;
  });

/** A hidden name in `folder` for content that is not complete yet. */
const temporaryIn = (folder: string) => join(folder, `.~schreibzeug-${crypto.randomUUID()}`);

/** Tried on the disk, as Windows does not tell the rights to a folder (fs `access`). */
const canWriteIn = async (folder: string): Promise<boolean> => {
  const temporary = temporaryIn(folder);
  const made = await writeFile(temporary, "").then(
    () => true,
    (error: unknown) => !isDenied(error),
  );
  await rm(temporary, { force: true }).catch(() => {});
  return made;
};

/** Renames, or says whether the folders cannot be changed or only what is in them. */
export const move = async (from: string, to: string): Promise<Result<null>> => {
  try {
    await rename(from, to);
    return ok(null);
  } catch (error) {
    if (!isDenied(error) && !isBusy(error)) throw error;
    const writable = (await canWriteIn(dirname(from))) && (await canWriteIn(dirname(to)));
    return fail("forbidden", writable ? "entry_locked" : "folder_read_only");
  }
};

/** Lets `fill` write a temporary file, which takes the real name once it is whole. */
export const writeWhole = async (
  target: string,
  fill: (temporary: string) => Promise<void>,
): Promise<Result<null>> => {
  const temporary = temporaryIn(dirname(target));
  try {
    const filled = await attempt(fill(temporary), "folder_read_only");
    return filled.ok ? await move(temporary, target) : filled;
  } finally {
    // In a folder without the rights there is nothing to remove, and trying fails.
    await rm(temporary, { force: true }).catch(() => {});
  }
};

/** Whether the file may be read, as a failed copy does not say which of the two files it is about. */
export const readable = (path: string): Promise<Result<void>> =>
  attempt(
    open(path, "r").then((file) => file.close()),
    "file_unreadable",
  );
