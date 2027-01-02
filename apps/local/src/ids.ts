import { createHash } from "node:crypto";

/**
 * Ids for the files and folders under the root. The API speaks of nodes by UUID; a folder on disk
 * has only paths. A path's id is a UUID v5 of the path (RFC 9562 §5.5), so it is the same after a
 * restart and a link to a file keeps working. A rename keeps the id for as long as the process runs,
 * so an open editor and the file list stay on the same node.
 *
 * Paths here are relative to the root, with "/" between the parts and no leading slash.
 */

/** Our own namespace for the v5 UUIDs (generated once). */
const NAMESPACE = "6f1c2a52-0d7e-4b8e-9a43-5d3c7b1e2f90";

const bytesOf = (uuid: string): Buffer => Buffer.from(uuid.replaceAll("-", ""), "hex");

const format = (hex: string): string =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

export const uuidV5 = (name: string, namespace = NAMESPACE): string => {
  const hash = createHash("sha1").update(bytesOf(namespace)).update(name, "utf8").digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  return format(hash.subarray(0, 16).toString("hex"));
};

/**
 * What a file or folder keeps in the trash and when it comes back out (fs.Stats): a new one at its path has another.
 * On Windows a new file can have the same inode and time of creation (test/units.test.ts), so its last change counts
 * too; not that of a folder, which every entry in it changes.
 */
export type Identity = {
  dev: number;
  ino: number;
  birthtimeMs: number;
  mtimeMs: number;
  isDirectory: () => boolean;
};

const keyOf = (self: Identity) =>
  [self.dev, self.ino, self.birthtimeMs, self.isDirectory() ? "" : self.mtimeMs].join(":");

export type Ids = {
  /** With `self`, a deleted file that is back has the id it had, wherever it is now. */
  idOf: (path: string, self?: Identity) => string;
  /** The path of an id handed out by this process, or null. */
  pathOf: (id: string) => string | null;
  /** A file or folder moved: it, and for a folder everything in it, keeps its id. */
  moved: (from: string, to: string) => void;
  /** The paths with an id at and below this one. */
  within: (path: string) => string[];
  /**
   * These were deleted: nothing has their ids any more. Whatever comes to such a path next is another file and gets
   * another id, so an open editor of the old one cannot save over it.
   */
  gone: (deleted: Array<{ path: string; self: Identity | null }>) => void;
  /** Where a deleted file was, or null for an id that is not gone. */
  goneFrom: (id: string) => string | null;
};

const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

export const createIds = (): Ids => {
  const byPath = new Map<string, string>();
  const byId = new Map<string, string>();
  /** Of each deleted file the path it had; its id stays taken. */
  const gonePaths = new Map<string, string>();

  const remember = (path: string, id: string) => {
    byPath.set(path, id);
    byId.set(id, path);
  };

  /** The ids of what was deleted, to know it again. */
  const deletedIds = new Map<string, string>();

  return {
    idOf: (path, self) => {
      const known = byPath.get(path);
      if (known) return known;
      const back = self && deletedIds.get(keyOf(self));
      if (back && gonePaths.delete(back)) {
        remember(path, back);
        return back;
      }
      // A new file at a path that had another file's id before, now moved or gone, gets a fresh one;
      // v5 of the path is free otherwise.
      const derived = uuidV5(path);
      const taken = byId.size + gonePaths.size;
      const id = byId.has(derived) || gonePaths.has(derived) ? uuidV5(`${path}\u0000${taken}`) : derived;
      remember(path, id);
      return id;
    },
    pathOf: (id) => byId.get(id) ?? null,
    moved: (from, to) => {
      const affected = [...byPath.entries()].filter(([path]) => isInside(path, from));
      for (const [path] of affected) byPath.delete(path);
      for (const [path, id] of affected) remember(`${to}${path.slice(from.length)}`, id);
    },
    within: (path) => [...byPath.keys()].filter((known) => isInside(known, path)),
    gone: (deleted) => {
      for (const { path, self } of deleted) {
        const id = byPath.get(path);
        if (!id) continue;
        byPath.delete(path);
        byId.delete(id);
        gonePaths.set(id, path);
        // Without a time of creation, a new file with the inode of a deleted one would pass for it.
        if (self && self.birthtimeMs > 0) deletedIds.set(keyOf(self), id);
      }
    },
    goneFrom: (id) => gonePaths.get(id) ?? null,
  };
};
