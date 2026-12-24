import { numberedName } from "@schreibzeug/files-api";
import type { BlobStore } from "../blobs";
import type { Database, Queryable } from "../db/database";
import type { Result } from "../result";
import type { Accessible, UserId } from "./access";
import { mimeOf } from "./mime";
import * as repository from "./repository";

export type StoreDeps = { db: Database; blobs: BlobStore };

const via = ({ viaToken }: repository.SavedVia) => (viaToken ? { viaToken } : {});

/** How many numbered names (" (2)", " (3)" …) a new file tries before it gives up. */
export const MAX_NAME_ATTEMPTS = 50;

/** Tries again with the next number while the name is taken; `create` makes the name for its attempt. */
const numbered = (attempts: number, create: (attempt: number) => Result<Accessible>): Result<Accessible> => {
  for (let attempt = 1; ; attempt += 1) {
    const created = create(attempt);
    if (created.ok || created.error.kind !== "name_taken" || attempt >= attempts) return created;
  }
};

/**
 * A new file from bytes, as an upload makes it: the type by its name, the bytes in the blob store,
 * the first version. With `renumber`, a taken name becomes "Name (2).ext", "Name (3).ext" and so on
 * instead of failing.
 */
export const createStoredFile = async (
  { db, blobs }: StoreDeps,
  user: UserId,
  input: { parentId: string | null; name: string; bytes: Uint8Array } & repository.SavedVia,
  { renumber = false }: { renumber?: boolean } = {},
): Promise<Result<Accessible>> => {
  // Checked before the bytes go into the blob store.
  const parent = repository.findTargetFolder(db, user, input.parentId);
  if (!parent.ok) return parent;
  const content = { size: input.bytes.byteLength, sha256: await blobs.put(input.bytes) };
  return createNumberedFile(
    db,
    user,
    { parentId: input.parentId, name: input.name, ...content, ...via(input) },
    renumber ? MAX_NAME_ATTEMPTS : 1,
  );
};

/**
 * A new file over bytes already in the blob store, synchronous, so it can go into a transaction;
 * with more than one attempt a taken name becomes "Name (2).ext" and so on.
 */
export const createNumberedFile = (
  db: Queryable,
  user: UserId,
  input: { parentId: string | null; name: string; size: number; sha256: string } & repository.SavedVia,
  attempts: number,
): Result<Accessible> =>
  numbered(attempts, (attempt) => {
    const name = numberedName(input.name, attempt);
    return repository.createFile(db, user, {
      parentId: input.parentId,
      name,
      mime: mimeOf(name),
      size: input.size,
      sha256: input.sha256,
      ...via(input),
    });
  });

/**
 * A new folder at the top level of the user's files; a taken name becomes "Name (2)" and so on. The
 * number goes to the end, not before an "extension" as for a file: "Dr. Berger (2)".
 */
export const createNumberedFolder = (db: Queryable, user: UserId, name: string): Result<Accessible> =>
  numbered(MAX_NAME_ATTEMPTS, (attempt) =>
    repository.createFolder(db, user, {
      parentId: null,
      name: attempt > 1 ? `${name} (${attempt})` : name,
    }),
  );
