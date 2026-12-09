import { SEARCH_LIMIT, type SearchResult } from "@schreibzeug/files-api";
import { m } from "../paraglide/messages";

/** One letter finds nearly everything; the search starts with the second. */
const MIN_LENGTH = 2;

export const isSearchable = (term: string): boolean => term.trim().length >= MIN_LENGTH;

/**
 * The address of the search. Written by hand rather than through the router, which would read a
 * term like "2024" as JSON and put it in quotes (open-page.tsx `openParamsOf` has the same reason).
 */
export const searchHref = (term: string): string => `/search?q=${encodeURIComponent(term)}`;

/** The term in the address, as it was typed. */
export const searchTermOf = (searchStr: string): string => new URLSearchParams(searchStr).get("q") ?? "";

/**
 * Where a hit lies, for the line under its name: from the user's own files, or from what others
 * shared with them, down to its folder.
 */
export const placeOf = (result: SearchResult, labels: { own: string; shared: string }): string =>
  [result.role === "owner" ? labels.own : labels.shared, ...result.path].join(" / ");

/**
 * Whether the row offers renaming: that needs the folder the hit lies in (server repository.ts
 * `updateNode`), which a node shared on its own does not show.
 */
export const renamableHere = (result: SearchResult): boolean =>
  result.role === "owner" || result.path.length > 0;

/**
 * The line under the title, which a screen reader announces: what the search is doing, how many it
 * found, and whether the server stopped at its limit (it then sends one more than SEARCH_LIMIT).
 */
export const searchStatus = ({
  searchable,
  loading,
  count,
}: {
  searchable: boolean;
  loading: boolean;
  count: number | undefined;
}): string => {
  if (!searchable) return m.search_page_too_short();
  if (loading || count === undefined) return m.search_page_loading();
  if (count === 0) return m.search_page_empty();
  if (count > SEARCH_LIMIT) return m.search_page_limit({ count: SEARCH_LIMIT });
  return count === 1 ? m.search_page_count_one({ count }) : m.search_page_count_other({ count });
};
