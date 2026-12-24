import type { CursorLabel, FindCommands, SearchCommands, SearchState } from "@schreibzeug/editor-core";
import type { RefObject } from "react";
import { CursorLabels } from "./cursor-labels";
import { SearchBar } from "./search-bar";
import type { useSearchBar } from "./use-search-bar";

export type DocumentAreaProps = {
  /** The element the engine's frame is mounted in. */
  container: RefObject<HTMLDivElement | null>;
  search: SearchCommands | FindCommands | null;
  searchState: SearchState;
  searchBar: ReturnType<typeof useSearchBar>;
  /** The names over the others' cursors in a shared document. */
  cursorLabels?: readonly CursorLabel[];
};

/**
 * The document itself, with the others' names over their cursors and the search bar over its top
 * right corner when it is open.
 */
export const DocumentArea = ({
  container,
  search,
  searchState,
  searchBar,
  cursorLabels = [],
}: DocumentAreaProps) => (
  <div className="relative min-h-0 min-w-0 flex-1">
    <div ref={container} className="h-full bg-[var(--muted)]" />
    {cursorLabels.length > 0 && <CursorLabels labels={cursorLabels} />}
    {searchBar.mode && (
      <SearchBar
        search={search}
        state={searchState}
        mode={searchBar.mode}
        request={searchBar.request}
        canReplace={searchBar.canReplace}
        onModeChange={searchBar.open}
        onClose={searchBar.close}
      />
    )}
  </div>
);
