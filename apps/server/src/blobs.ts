import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type BlobStore = {
  /** Stores the bytes and returns their SHA-256, which is also their key. Storing twice is free. */
  put: (bytes: Uint8Array) => Promise<string>;
  get: (sha256: string) => Promise<Uint8Array>;
  /** Every blob with when it was last stored, for the collection of the unused (blob-collection.ts). */
  list: () => Promise<{ sha256: string; storedAt: Date }[]>;
  /**
   * Removes the blob, but only if it was not stored again since `storedAt`, the time the listing showed;
   * answers whether it removed it. Storing the same bytes again races with the collection otherwise.
   */
  remove: (sha256: string, storedAt: Date) => Promise<boolean>;
  /** The temporary files `put` leaves behind when the process ends before the rename, with their last write. */
  temporaries: () => Promise<{ name: string; storedAt: Date }[]>;
  removeTemporary: (name: string) => Promise<void>;
};

const SHA256 = /^[0-9a-f]{64}$/;
/** What `put` names its temporary file (`.tmp-<uuid>`, in the root folder); nothing else is ever removed as one. */
const TEMPORARY = /^\.tmp-[0-9a-f-]{36}$/;

export const sha256Of = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

/**
 * One task at a time per key, in the order they come. The server is a single process, so this is
 * enough to keep `put` and `remove` of one blob apart; it is kept per file, not per store, because
 * more than one store may be open on the same folder.
 */
const queues = new Map<string, Promise<void>>();
const exclusively = <T>(key: string, task: () => Promise<T>): Promise<T> => {
  const result = (queues.get(key) ?? Promise.resolve()).then(task);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return result;
};

/**
 * Content-addressed files under `dir/ab/abcdef…`. A blob is written to a temporary name and then
 * renamed, so a crash never leaves a half-written blob under a real key.
 */
export const createBlobStore = (dir: string): BlobStore => {
  const pathOf = (sha256: string): string => {
    if (!SHA256.test(sha256)) throw new Error(`not a blob key: ${sha256}`);
    return join(dir, sha256.slice(0, 2), sha256);
  };

  const write = async (sha256: string, target: string, bytes: Uint8Array): Promise<void> => {
    await mkdir(join(dir, sha256.slice(0, 2)), { recursive: true });
    const temporary = join(dir, `.tmp-${randomUUID()}`);
    try {
      await writeFile(temporary, bytes);
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
  };

  return {
    put: async (bytes) => {
      const sha256 = sha256Of(bytes);
      const target = pathOf(sha256);
      // Under the lock of the blob, so the collection (`remove`) cannot delete it between the check
      // and the new time, nor between the new time and the row that refers to it.
      await exclusively(target, async () => {
        // Stored again: the new time keeps the collection off it until its row is written.
        if (await exists(target)) {
          const now = new Date();
          return utimes(target, now, now);
        }
        return write(sha256, target, bytes);
      });
      return sha256;
    },
    get: async (sha256) => new Uint8Array(await readFile(pathOf(sha256))),
    list: async () => {
      const folders = await readdir(dir).catch(() => [] as string[]);
      const names = (
        await Promise.all(folders.map((folder) => readdir(join(dir, folder)).catch(() => [] as string[])))
      )
        .flat()
        .filter((name) => SHA256.test(name));
      const listed = await Promise.all(
        names.map((sha256) =>
          stat(pathOf(sha256)).then(
            ({ mtime }) => ({ sha256, storedAt: mtime }),
            () => null, // removed meanwhile
          ),
        ),
      );
      return listed.filter((blob) => blob !== null);
    },
    remove: (sha256, storedAt) => {
      const target = pathOf(sha256);
      return exclusively(target, async () => {
        // The listing is older than the lock: bytes stored again meanwhile have a newer time and stay.
        const current = await stat(target).then(
          ({ mtime }) => mtime,
          () => null, // gone already
        );
        if (current === null || current.getTime() !== storedAt.getTime()) return false;
        await rm(target, { force: true });
        return true;
      });
    },
    temporaries: async () => {
      const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => TEMPORARY.test(name));
      const listed = await Promise.all(
        names.map((name) =>
          stat(join(dir, name)).then(
            ({ mtime }) => ({ name, storedAt: mtime }),
            () => null, // renamed or removed meanwhile
          ),
        ),
      );
      return listed.filter((file) => file !== null);
    },
    removeTemporary: async (name) => {
      if (!TEMPORARY.test(name)) throw new Error(`not a temporary file: ${name}`);
      await rm(join(dir, name), { force: true });
    },
  };
};
