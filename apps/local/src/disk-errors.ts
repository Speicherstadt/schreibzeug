import type { ApiErrorCode } from "@schreibzeug/files-api";
import { fail, ok, type Result } from "@schreibzeug/server/result";

/**
 * What the system refuses on a disk (errno(3), on Windows as libuv maps it), in the words of the files API. Without
 * `node:` modules, as app.ts also runs in the browser (the demo, apps/web src/demo).
 */
const among =
  (...codes: string[]) =>
  (error: unknown): boolean =>
    error instanceof Error && "code" in error && codes.includes(String(error.code));

/** No rights, or a drive that is read-only. */
export const isDenied = among("EACCES", "EPERM", "EROFS");
/** Another program has it open, on Windows (ERROR_SHARING_VIOLATION); renaming there can also say EPERM. */
export const isBusy = among("EBUSY");
/** The drive is full, or the person's share of it. */
export const isFull = among("ENOSPC", "EDQUOT");
/** It is gone, or no longer a folder. */
export const isGone = among("ENOENT", "ENOTDIR");

/** One step on the disk, with `denied` as the failure when the rights are missing. What has no words still throws. */
export const attempt = <T>(step: Promise<T>, denied: ApiErrorCode): Promise<Result<T>> =>
  step.then(ok<T>, (error: unknown) => {
    if (isDenied(error)) return fail("forbidden", denied);
    if (isBusy(error)) return fail("forbidden", "file_in_use");
    if (isGone(error)) return fail("not_found", "not_found");
    throw error;
  });
