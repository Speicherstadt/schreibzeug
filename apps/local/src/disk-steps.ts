import { open, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fail, ok, type Result } from "@schreibzeug/server/result";
import { attempt, isBusy, isDenied } from "./disk-errors";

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
