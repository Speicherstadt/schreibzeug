import { useLocation, useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { isSearchable, searchHref, searchTermOf } from "./search";

/** How long typing has to pause before the search runs. */
const DELAY_MS = 250;

/** Whether a key pressed there is typing, which "/" must not take away. */
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** "/" anywhere on the page puts the cursor into the field, as on many sites with a search. */
const useSlashFocus = (input: React.RefObject<HTMLInputElement | null>) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target))
        return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [input]);
};

/**
 * The search in the head of the file pages. The term lives in the address (/search?q=…), so Back and
 * reloading keep it; typing on the search page replaces the address instead of adding a step for
 * every pause.
 */
export const SearchField = () => {
  const navigate = useNavigate();
  const { pathname, searchStr } = useLocation();
  const onSearchPage = pathname === "/search";
  const term = onSearchPage ? searchTermOf(searchStr) : "";
  const [value, setValue] = useState(term);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The term this field last put into the address; any other came from Back, Forward or a link.
  const sent = useRef(term);
  useSlashFocus(input);

  useEffect(() => {
    if (term === sent.current) return;
    sent.current = term;
    clearTimeout(timer.current);
    setValue(term);
  }, [term]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const change = (next: string) => {
    setValue(next);
    clearTimeout(timer.current);
    if (!onSearchPage && !isSearchable(next)) return;
    timer.current = setTimeout(() => {
      sent.current = next;
      void navigate({ href: searchHref(next), replace: onSearchPage });
    }, DELAY_MS);
  };

  return (
    <search className="relative w-full max-w-md">
      <Search
        size={16}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted-foreground)]"
      />
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(event) => change(event.target.value)}
        aria-label={m.search_field_label()}
        aria-keyshortcuts="/"
        placeholder={m.search_field_placeholder()}
        maxLength={200}
        className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--background)] pr-3 pl-9 text-sm outline-none focus:border-[var(--foreground)]"
      />
    </search>
  );
};
