import type { FindCommands, SearchCommands, SearchQuery, SearchState } from "@schreibzeug/editor-core";
import { CaseSensitive, ChevronDown, ChevronUp, WholeWord, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import type { SearchMode } from "./use-search-bar";

export type SearchBarProps = {
  /** A PDF offers finding only (`canReplace` is false then). */
  search: SearchCommands | FindCommands | null;
  state: SearchState;
  /** "replace" shows the second row; someone who may only look gets "find" only. */
  mode: SearchMode;
  /** Changes whenever the bar is asked for, also while it is open. */
  request: number;
  canReplace: boolean;
  onModeChange: (mode: SearchMode) => void;
  onClose: () => void;
};

const inputClass =
  "h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-sm outline-none focus:border-[var(--foreground)]";

/** "2 von 5", "Keine Treffer", or how many were replaced. */
const resultText = ({ current, total, replaced }: SearchState, text: string): string => {
  if (replaced !== null)
    return replaced === 1
      ? m.search_bar_replaced_one({ count: replaced })
      : m.search_bar_replaced_other({ count: replaced });
  if (!text) return "";
  if (total === 0) return m.search_bar_no_matches();
  return m.search_bar_position({ current: current + 1, total });
};

/** How long typing pauses before the search runs, as web-apps waits (Search.js onInputSearchChange). */
const TYPING_PAUSE_MS = 300;

/** Drops the search that waits for the typing pause; true when there was one. */
const cancelPending = (pending: RefObject<ReturnType<typeof setTimeout> | null>): boolean => {
  const timer = pending.current;
  if (timer === null) return false;
  clearTimeout(timer);
  pending.current = null;
  return true;
};

/**
 * Find and replace over the document, at its top right as in an office suite. Searching starts
 * while typing; Enter goes to the next match, Shift+Enter to the previous. Closing takes the marks
 * of the matches away.
 */
export const SearchBar = ({
  search,
  state,
  mode,
  request,
  canReplace,
  onModeChange,
  onClose,
}: SearchBarProps) => {
  const [query, setQuery] = useState<SearchQuery>({ text: "", matchCase: false, wholeWords: false });
  const [replacement, setReplacement] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Strg+F again while the bar is open puts the cursor back into it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus whenever the bar is asked for again
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [request]);

  useEffect(() => {
    if (!search) return;
    pending.current = setTimeout(() => {
      pending.current = null;
      return query.text ? search.find(query, true) : search.end();
    }, TYPING_PAUSE_MS);
    return () => void cancelPending(pending);
  }, [search, query]);

  useEffect(() => () => search?.end(), [search]);

  // Whoever acts before the pause is over has already searched for them: the waiting search must not
  // run on top (it would jump a match further, or replace "1 ersetzt" by "Keine Treffer").
  // With the field emptied, what waits is not a search but its end, which takes the marks away: it stays.
  const cancelSearch = () => query.text !== "" && cancelPending(pending);
  const go = (forward: boolean) => {
    cancelSearch();
    search?.find(query, forward);
  };
  // Replacing needs the search to have run (the selected match; in the sheet, a search at all), so a
  // search that is still waiting runs first.
  const searched = () => {
    if (cancelSearch()) search?.find(query, true);
    return search && "replace" in search ? search : null;
  };
  const replace = () => searched()?.replace(query, replacement);
  const replaceAll = () => searched()?.replaceAll(query, replacement);
  const toggle = (option: "matchCase" | "wholeWords") => setQuery({ ...query, [option]: !query[option] });

  return (
    <search
      aria-label={m.search_bar_label()}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
      className="absolute top-3 right-4 z-10 flex w-[min(26rem,calc(100%-2rem))] flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg"
    >
      <div className="flex items-center gap-1">
        <input
          ref={input}
          aria-label={m.common_find()}
          placeholder={m.common_find()}
          value={query.text}
          onChange={(event) => setQuery({ ...query, text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") go(!event.shiftKey);
          }}
          className={inputClass}
        />
        <span
          data-testid="search-result"
          className="w-24 shrink-0 text-right text-xs text-[var(--muted-foreground)] tabular-nums"
        >
          {resultText(state, query.text)}
        </span>
        <Button
          variant="ghost"
          aria-label={m.search_bar_previous()}
          disabled={!query.text}
          onClick={() => go(false)}
        >
          <ChevronUp size={15} />
        </Button>
        <Button
          variant="ghost"
          aria-label={m.search_bar_next()}
          disabled={!query.text}
          onClick={() => go(true)}
        >
          <ChevronDown size={15} />
        </Button>
        <Button variant="ghost" aria-label={m.search_bar_close()} onClick={onClose}>
          <X size={15} />
        </Button>
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="toggle"
          aria-label={m.search_bar_match_case()}
          aria-pressed={query.matchCase}
          onClick={() => toggle("matchCase")}
        >
          <CaseSensitive size={16} />
        </Button>
        <Button
          variant="toggle"
          aria-label={m.search_bar_whole_words()}
          aria-pressed={query.wholeWords}
          onClick={() => toggle("wholeWords")}
        >
          <WholeWord size={16} />
        </Button>
        {canReplace && mode === "find" && (
          <Button variant="ghost" className="ml-auto" onClick={() => onModeChange("replace")}>
            {m.search_bar_show_replace()}
          </Button>
        )}
      </div>
      {canReplace && mode === "replace" && (
        <div className="flex items-center gap-1">
          <input
            aria-label={m.search_bar_replace_with()}
            placeholder={m.search_bar_replace_with()}
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") replace();
            }}
            className={inputClass}
          />
          <Button variant="outline" disabled={!query.text} onClick={replace}>
            {m.common_replace()}
          </Button>
          <Button variant="outline" disabled={!query.text} onClick={replaceAll}>
            {m.search_bar_replace_all()}
          </Button>
        </div>
      )}
    </search>
  );
};
