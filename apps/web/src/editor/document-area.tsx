import type { CursorLabel, SearchCommands, SearchState, ViewCommands } from "@schreibzeug/editor-core";
import type { RefObject } from "react";
import { CursorLabels } from "./cursor-labels";
import { SearchBar } from "./search-bar";
import type { useSearchBar } from "./use-search-bar";
import { ZoomBar } from "./zoom-bar";

export type DocumentAreaProps = {
  /** The element the engine's frame is mounted in. */
  container: RefObject<HTMLDivElement | null>;
  search: SearchCommands | null;
  searchState: SearchState;
  searchBar: ReturnType<typeof useSearchBar>;
  readOnly: boolean;
  /** Zoom commands and the zoom in percent, for the bar under the document. */
  view: ViewCommands | null;
  zoom: number | null;
  /** A spreadsheet: its zoom-in key differs (zoom-bar.tsx). */
  sheet?: boolean;
  /** The names over the others' cursors in a shared document. */
  cursorLabels?: readonly CursorLabel[];
};

/**
 * The document itself, with the others' names over their cursors and the search bar over its top
 * right corner when it is open, and the zoom bar under it.
 */
export const DocumentArea = ({
  container,
  search,
  searchState,
  searchBar,
  readOnly,
  view,
  zoom,
  sheet = false,
  cursorLabels = [],
}: DocumentAreaProps) => (
  <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <div ref={container} className="min-h-0 flex-1 bg-[var(--muted)]" />
    {cursorLabels.length > 0 && <CursorLabels labels={cursorLabels} />}
    {searchBar.mode && (
      <SearchBar
        search={search}
        state={searchState}
        mode={searchBar.mode}
        canReplace={!readOnly}
        onModeChange={searchBar.open}
        onClose={searchBar.close}
      />
    )}
    <ZoomBar view={view} zoom={zoom} sheet={sheet} />
  </div>
);
