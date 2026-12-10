import type { FileNode } from "@schreibzeug/files-api";
import { getLocale } from "../paraglide/runtime";

export type SortColumn = "name" | "changed" | "size";
export type SortDirection = "asc" | "desc";
export type Sort = { column: SortColumn; direction: SortDirection };
/** The lists that remember their own order: "Zuletzt" sorted by name would no longer say what it is. */
export type SortList = "folder" | "recent" | "shared" | "search" | "trash";

export const SORT_COLUMNS: readonly SortColumn[] = ["name", "changed", "size"];
const DIRECTIONS: readonly SortDirection[] = ["asc", "desc"];

/**
 * The order each list comes in from the server, where it is a column's (server repository.ts
 * `listChildren`, `listRecent`, `listTrash`); the newest share first and the search's files before
 * folders are none, so no column is marked there.
 */
export const SERVER_SORT: Record<SortList, Sort | null> = {
  folder: { column: "name", direction: "asc" },
  recent: { column: "changed", direction: "desc" },
  trash: { column: "changed", direction: "desc" },
  shared: null,
  search: null,
};

/** Where a column starts, as file managers do: A to Z, the newest, the largest. */
const FIRST_DIRECTION: Record<SortColumn, SortDirection> = { name: "asc", changed: "desc", size: "desc" };

/** Names as people read them: "Angebot 9" before "Angebot 10", "angebot" next to "Angebot". */
const collator = () => new Intl.Collator(getLocale(), { numeric: true, sensitivity: "base" });

/** The date the table shows: in the trash when it went there (node-table.tsx). */
const changedOf = (node: FileNode): number => Date.parse(node.trashedAt ?? node.updatedAt);

/**
 * A copy of `nodes` in the chosen order, folders on top as in a folder's listing (server
 * repository.ts `listChildren`); equal values by name. Without a choice, the order the server sent.
 */
export const sortNodes = <N extends FileNode>(nodes: readonly N[], sort: Sort | null): N[] => {
  if (!sort) return [...nodes];
  const { compare } = collator();
  const sign = sort.direction === "asc" ? 1 : -1;
  const byColumn: Record<SortColumn, (a: N, b: N) => number> = {
    name: (a, b) => compare(a.name, b.name),
    changed: (a, b) => changedOf(a) - changedOf(b),
    size: (a, b) => (a.size ?? 0) - (b.size ?? 0),
  };
  return [...nodes].sort(
    (a, b) =>
      Number(b.kind === "folder") - Number(a.kind === "folder") ||
      sign * byColumn[sort.column](a, b) ||
      compare(a.name, b.name),
  );
};

/** A click on a column's head: the same column turns round, another starts where people look first. */
export const nextSort = (current: Sort | null, column: SortColumn): Sort =>
  current?.column === column
    ? { column, direction: current.direction === "asc" ? "desc" : "asc" }
    : { column, direction: FIRST_DIRECTION[column] };

/** `aria-sort` for a column's head: only on the column the list is sorted by. */
export const ariaSortOf = (sort: Sort | null, column: SortColumn): "ascending" | "descending" | undefined =>
  sort?.column === column ? (sort.direction === "asc" ? "ascending" : "descending") : undefined;

export const stringifySort = ({ column, direction }: Sort): string => `${column}:${direction}`;

export const parseSort = (value: string | null): Sort | null => {
  const [column, direction] = value?.split(":") ?? [];
  const knownColumn = SORT_COLUMNS.find((each) => each === column);
  const knownDirection = DIRECTIONS.find((each) => each === direction);
  return knownColumn && knownDirection ? { column: knownColumn, direction: knownDirection } : null;
};

type Reading = Pick<Storage, "getItem"> | null;
type Writing = Pick<Storage, "setItem"> | null;

const globalStorage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/**
 * The order chosen for a list, remembered in this browser. Storage may be missing or refuse
 * (private windows); then the order holds until the page is left.
 */
export const sortStorage = (list: SortList) => {
  const key = `schreibzeug.sort.${list}`;
  return {
    read: (storage: Reading = globalStorage()): Sort | null => {
      try {
        return parseSort(storage?.getItem(key) ?? null);
      } catch {
        return null;
      }
    },
    write: (sort: Sort, storage: Writing = globalStorage()): void => {
      try {
        storage?.setItem(key, stringifySort(sort));
      } catch {
        // Kept until the page is left.
      }
    },
  };
};
