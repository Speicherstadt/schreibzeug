import { useState } from "react";
import { useReturnFocus } from "../ui/return-focus";

export type SearchMode = "find" | "replace";

/** Whether the search bar is open, and whether with replace; someone who may only look just finds. */
export const useSearchBar = (canReplace: boolean) => {
  const [mode, setMode] = useState<SearchMode | null>(null);
  // Zählt jedes Strg+F und Strg+H, auch bei offener Leiste: Jedes holt den Cursor ins Suchfeld.
  const [request, setRequest] = useState(0);
  useReturnFocus(mode !== null);
  return {
    mode,
    canReplace,
    request,
    open: (next: SearchMode) => {
      setMode(next === "replace" && !canReplace ? "find" : next);
      setRequest((count) => count + 1);
    },
    close: () => setMode(null),
  };
};
