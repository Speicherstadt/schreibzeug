import type { Stats } from "node:fs";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { copyName, type FileNode, type FolderListing } from "@schreibzeug/files-api";
import { mimeOf } from "@schreibzeug/server/files/mime";
import { fail, ok, type Result } from "@schreibzeug/server/result";
import { attempt } from "./disk-errors";
import { allClosed, copyWhole, move, overwrite, writeWhole } from "./disk-steps";
import type { Ids } from "./ids";

/**
 * The files API's operations on a folder of the computer: the folder is "Meine Dateien", its
 * subfolders are folders, its files are files. Nothing is stored beside them; a save overwrites
 * the file as Word or Excel would. Paths are relative to the root ("Briefe/Antrag.docx").
 */

/** What the file list leaves out: hidden files, Office's lock files, the system's folder notes. */
const HIDDEN_NAMES = new Set(["desktop.ini", "thumbs.db", "$recycle.bin"]);
export const isVisible = (name: string): boolean =>
  !name.startsWith(".") && !name.startsWith("~$") && !HIDDEN_NAMES.has(name.toLowerCase());

const MAX_COPY_ATTEMPTS = 50;
/** How deep "Zuletzt bearbeitet" and an unknown id are looked for, and how many files at most. */
const MAX_DEPTH = 6;
const MAX_WALKED = 5000;

/** A name the file list would leave out is refused before anything happens on disk. */
const visibleName = (name: string): Result<string> =>
  isVisible(name) ? ok(name) : fail("invalid", "name_hidden");

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const childPath = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);

/** Folders first, then by name, as the list shows them. */
const inListOrder = (a: FileNode, b: FileNode): number =>
  Number(b.kind === "folder") - Number(a.kind === "folder") ||
  a.name.localeCompare(b.name, "de", { sensitivity: "base" }) ||
  a.name.localeCompare(b.name);

/** What the list shows of a folder on the disk, as names. */
const visibleNames = (folder: string): Promise<Result<string[]>> =>
  attempt(
    readdir(folder).then((names) => names.filter(isVisible)),
    "folder_unreadable",
  );

const thereOf = (nodes: Result<FileNode>[]): FileNode[] =>
  nodes.flatMap((node) => (node.ok ? [node.value] : []));

const listingOf = (
  folder: FileNode | null,
  path: FileNode[],
  children: Result<FileNode[]>,
): Result<FolderListing> => (children.ok ? ok({ folder, path, children: children.value }) : children);

const newest = (files: FileNode[], limit: number): FileNode[] =>
  files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);

export type FolderDeps = {
  root: string;
  ids: Ids;
  /** Moves a file or folder into the system's trash (trash.ts). */
  trash: (absolutePath: string) => Promise<Result<null>>;
  /** How many saves a file has had in this process, as the API's version number. */
  versions?: Map<string, number>;
};

/** Wie der Server: Es fehlt der Zielordner, nicht der Eintrag, um den es geht. */
const withoutTarget = <T extends { ok: false; error: { kind: string } }>(folder: T) =>
  folder.error.kind === "not_found" ? fail("not_found", "target_not_found") : folder;

/** One write of a file at a time, in the order they came. */
const createTurns = () => {
  const writing = new Map<string, Promise<unknown>>();
  return <T>(id: string, write: () => Promise<T>): Promise<T> => {
    const next = (writing.get(id) ?? Promise.resolve()).catch(() => {}).then(write);
    writing.set(id, next);
    void next
      .finally(() => {
        if (writing.get(id) === next) writing.delete(id);
      })
      .catch(() => {});
    return next;
  };
};

type Trashing = Pick<FolderDeps, "trash" | "ids"> & {
  find: (id: string) => Promise<Result<FileNode & { path: string }>>;
  absolute: (path: string) => string | null;
  statOf: (path: string) => Promise<Stats | null>;
};

/** None for a file with further hard links: they are the same file to the system, and it is not the one deleted. */
const identityOf = (stats: Stats | null | undefined): Stats | null =>
  stats && (stats.isDirectory() || stats.nlink === 1) ? stats : null;

/** Takes its turn with the writes of the file: one still under way would put it back. */
const trashIn = async (
  { find, absolute, statOf, trash, ids }: Trashing,
  id: string,
): Promise<Result<FileNode>> => {
  const found = await find(id);
  if (!found.ok) return found;
  const { path, ...node } = found.value;
  const target = absolute(path);
  const before = new Map(
    await Promise.all(ids.within(path).map(async (inside) => [inside, await statOf(inside)] as const)),
  );
  const moved = target ? await trash(target) : fail<null>("not_found", "not_found");
  if (!moved.ok) return moved;
  // Asked again: a list of the folder in the meantime gives ids to more of what is in it.
  ids.gone(ids.within(path).map((inside) => ({ path: inside, self: identityOf(before.get(inside)) })));
  return ok({ ...node, trashedAt: new Date().toISOString() });
};

export const createFolder = ({ root: rootFolder, ids, trash, versions = new Map() }: FolderDeps) => {
  const root = resolve(rootFolder);

  /** The absolute path, or null for one that would leave the root. */
  const absolute = (path: string): string | null => {
    const target = resolve(root, ...path.split("/").filter(Boolean));
    return target === root || target.startsWith(root + sep) ? target : null;
  };

  const statOf = (path: string): Promise<Stats | null> => {
    const target = absolute(path);
    return target ? stat(target).catch(() => null) : Promise.resolve(null);
  };

  const versionOf = (id: string) => versions.get(id) ?? 1;

  const inTurn = createTurns();

  const toNode = (path: string, stats: Stats, parent: Stats | null): FileNode => {
    const id = ids.idOf(path, stats);
    const file = stats.isFile();
    return {
      id,
      parentId: path.includes("/") ? ids.idOf(parentOf(path), parent ?? undefined) : null,
      kind: file ? "file" : "folder",
      name: nameOf(path),
      mime: file ? mimeOf(path) : null,
      size: file ? stats.size : null,
      version: file ? versionOf(id) : null,
      createdAt: (stats.birthtimeMs > 0 ? stats.birthtime : stats.ctime).toISOString(),
      updatedAt: stats.mtime.toISOString(),
      trashedAt: null,
      role: "owner",
    };
  };

  const nodeAt = async (path: string): Promise<Result<FileNode>> => {
    const target = path && isVisible(nameOf(path)) ? absolute(path) : null;
    // The rights to ask about a file are those of its folder; without them it is not gone.
    const asked = target ? await attempt(stat(target), "folder_unreadable").catch(() => null) : null;
    if (asked && !asked.ok) return asked;
    const stats = asked?.value;
    return stats && (stats.isFile() || stats.isDirectory())
      ? ok(toNode(path, stats, path.includes("/") ? await statOf(parentOf(path)) : null))
      : fail("not_found", "not_found");
  };

  const visibleChildren = async (folder: string): Promise<Result<string[]>> => {
    const target = absolute(folder);
    const names = target ? await visibleNames(target) : fail<string[]>("not_found", "not_found");
    return names.ok ? ok(names.value.map((name) => childPath(folder, name))) : names;
  };

  /** Looks for an id this process has not handed out yet, e.g. a link opened after a restart. */
  const search = async (id: string, folder = "", depth = 0): Promise<string | null> => {
    if (depth > MAX_DEPTH) return null;
    const children = await visibleChildren(folder).catch(() => null);
    for (const path of children?.ok ? children.value : []) {
      const stats = await statOf(path);
      if (ids.idOf(path, stats ?? undefined) === id) return path;
      const found = stats?.isDirectory() ? await search(id, path, depth + 1) : null;
      if (found !== null) return found;
    }
    return null;
  };

  const pathOf = async (id: string): Promise<string | null> => {
    const gone = ids.goneFrom(id);
    if (gone === null) return ids.pathOf(id) ?? (await search(id));
    const stats = await statOf(gone);
    return stats && ids.idOf(gone, stats) === id ? gone : null;
  };

  const find = async (id: string): Promise<Result<FileNode & { path: string }>> => {
    const path = await pathOf(id);
    if (path === null) return fail("not_found", "not_found");
    const node = await nodeAt(path);
    return node.ok ? ok({ ...node.value, path }) : node;
  };

  const findKind = async (id: string, kind: FileNode["kind"]) => {
    const found = await find(id);
    if (!found.ok || found.value.kind === kind) return found;
    return kind === "folder"
      ? fail<typeof found.value>("not_a_folder", "not_a_folder")
      : fail<typeof found.value>("not_found", "not_found");
  };

  /** The folder something goes into: the root for null. */
  const targetFolder = async (parentId: string | null): Promise<Result<string>> => {
    if (parentId === null) return ok("");
    const folder = await findKind(parentId, "folder");
    return folder.ok ? ok(folder.value.path) : withoutTarget(folder);
  };

  /** True when the name is free, or names `self` (a rename that changes only the case). */
  const isFree = async (path: string, self?: Stats): Promise<boolean> => {
    const existing = await statOf(path);
    return !existing || (self !== undefined && existing.ino === self.ino && existing.dev === self.dev);
  };

  const list = async (folder: string): Promise<Result<FileNode[]>> => {
    const children = await visibleChildren(folder);
    if (!children.ok) return children;
    const listed = thereOf(await Promise.all(children.value.map(nodeAt)));
    const isClosed = listed.length === 0 && (await allClosed(children.value.map((path) => join(root, path))));
    return isClosed ? fail("forbidden", "folder_unreadable") : ok(listed.sort(inListOrder));
  };

  /** The folders from below the root down to the folder itself, as the breadcrumb shows them. */
  const pathTo = async (path: string): Promise<FileNode[]> => {
    const parts = path.split("/");
    const paths = parts.map((_, index) => parts.slice(0, index + 1).join("/"));
    return thereOf(await Promise.all(paths.map(nodeAt)));
  };

  /** Something new in a folder; `make` puts it at its place on the disk. */
  const create = async (
    parentId: string | null,
    name: string,
    make: (target: string) => Promise<Result<unknown>>,
  ): Promise<Result<FileNode>> => {
    const visible = visibleName(name);
    if (!visible.ok) return visible;
    const folder = await targetFolder(parentId);
    if (!folder.ok) return folder;
    const path = childPath(folder.value, name);
    const target = absolute(path);
    if (!target || !(await isFree(path))) return fail("name_taken", "name_taken");
    const made = await make(target);
    return made.ok ? nodeAt(path) : made;
  };

  return {
    root,
    find,
    findFile: (id: string) => findKind(id, "file"),

    listing: async (parentId: string | null): Promise<Result<FolderListing>> => {
      if (parentId === null) return listingOf(null, [], await list(""));
      const folder = await findKind(parentId, "folder");
      if (!folder.ok) return folder;
      const { path, ...node } = folder.value;
      return listingOf(node, await pathTo(path), await list(path));
    },

    createFolder: (parentId: string | null, name: string) =>
      create(parentId, name, (target) => attempt(mkdir(target), "folder_read_only")),

    createFile: (parentId: string | null, name: string, bytes: Uint8Array) =>
      create(parentId, name, (target) => writeWhole(target, bytes)),

    update: async (
      id: string,
      update: { name?: string; parentId?: string | null },
    ): Promise<Result<FileNode>> => {
      const visible = update.name === undefined ? ok(null) : visibleName(update.name);
      if (!visible.ok) return visible;
      const found = await find(id);
      if (!found.ok) return found;
      const { path } = found.value;
      const folder = update.parentId === undefined ? ok(parentOf(path)) : await targetFolder(update.parentId);
      if (!folder.ok) return folder;
      if (found.value.kind === "folder" && (folder.value === path || folder.value.startsWith(`${path}/`)))
        return fail("invalid", "move_into_itself");
      const next = childPath(folder.value, update.name ?? nameOf(path));
      if (next === path) return nodeAt(path);
      const [from, to, self] = [absolute(path), absolute(next), await statOf(path)];
      if (!from || !to || !self || !(await isFree(next, self))) return fail("name_taken", "name_taken");
      const moved = await move(from, to);
      if (!moved.ok) return moved;
      ids.moved(path, next);
      return nodeAt(next);
    },

    trash: (id: string): Promise<Result<FileNode>> =>
      inTurn(id, () => trashIn({ find, absolute, statOf, trash, ids }, id)),

    read: async (id: string): Promise<Result<{ node: FileNode; bytes: Uint8Array }>> => {
      const found = await findKind(id, "file");
      const target = found.ok ? absolute(found.value.path) : null;
      if (!found.ok || !target) return found.ok ? fail("not_found", "not_found") : found;
      const { path: _, ...node } = found.value;
      const bytes = await attempt(readFile(target), "file_unreadable");
      return bytes.ok ? ok({ node, bytes: new Uint8Array(bytes.value) }) : bytes;
    },

    /** The file's version number now, without looking at the disk: the relay asks right before a save. */
    versionOf,

    /**
     * Overwrites the file. With `over`, only while the file on disk is still those bytes (their
     * SHA-256, files-api ifMatchOf), also when another program wrote it meanwhile; saves of one
     * file take turns so two of them cannot both pass that check.
     */
    write: (id: string, bytes: Uint8Array, over: string | null = null): Promise<Result<FileNode>> =>
      inTurn(id, async () => {
        const found = await findKind(id, "file");
        const target = found.ok ? absolute(found.value.path) : null;
        if (!found.ok || !target) return found.ok ? fail("not_found", "not_found") : found;
        const replaced = await overwrite(target, bytes, over);
        if (!replaced.ok) return replaced;
        const written = await nodeAt(found.value.path);
        // Last, so that the relay hears of the new number before anyone can ask for it (`versionOf`).
        const version = versionOf(id) + 1;
        versions.set(id, version);
        return written.ok ? ok({ ...written.value, version }) : written;
      }),

    /** A copy next to the file, named with `mark` (files-api copyMarkOf). */
    copy: async (id: string, mark: string): Promise<Result<FileNode>> => {
      const found = await findKind(id, "file");
      if (!found.ok) return found;
      const { path, name } = found.value;
      for (let attempt = 1; attempt <= MAX_COPY_ATTEMPTS; attempt++) {
        const next = childPath(parentOf(path), copyName(name, attempt, mark));
        const [from, to] = [absolute(path), absolute(next)];
        if (from && to && (await isFree(next))) {
          const copied = await copyWhole(from, to);
          if (copied.ok) return nodeAt(next);
          // Someone took the name since `isFree`, such as a second copy made at the same time.
          if (copied.error.kind !== "name_taken") return copied;
        }
      }
      return fail("name_taken", "name_taken");
    },

    /** The files changed last, anywhere under the root (bounded, so a huge folder stays quick). */
    recent: async (limit = 50): Promise<Result<FileNode[]>> => {
      const files: FileNode[] = [];
      const walk = async (nodes: FileNode[], depth: number): Promise<void> => {
        for (const node of nodes) {
          if (files.length >= MAX_WALKED) return;
          if (node.kind === "file") files.push(node);
          else if (depth < MAX_DEPTH) {
            const path = await pathOf(node.id);
            // A subfolder that cannot be read has nothing to show here.
            const inside = path ? await list(path).catch(() => null) : null;
            if (inside?.ok) await walk(inside.value, depth + 1);
          }
        }
      };
      const top = await list("");
      if (!top.ok) return top;
      await walk(top.value, 0);
      return ok(newest(files, limit));
    },
  };
};

export type Folder = ReturnType<typeof createFolder>;
