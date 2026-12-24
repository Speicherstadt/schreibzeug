import { useState } from "react";
import { useReturnFocus } from "../ui/return-focus";

export type SearchMode = "find" | "replace";

/** Whether the search bar is open, and whether with replace; someone who may only look just finds. */
export const useSearchBar = (canReplace: boolean) => {
  const [mode, setMode] = useState<SearchMode | null>(null);
  useReturnFocus(mode !== null);
  return {
    mode,
    canReplace,
    open: (next: SearchMode) => setMode(next === "replace" && !canReplace ? "find" : next),
    close: () => setMode(null),
  };
};
