import { useLocation, useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isTypingTarget } from "../lib/keys";
import { m } from "../paraglide/messages";
import { isSearchable, searchHref, searchTermOf } from "./search";

/** How long typing has to pause before the search runs. */
const DELAY_MS = 250;

/**
 * "/" anywhere on the page puts the cursor into the field, as on many sites with a search. Not with
 * Ctrl, Alt or Meta, except AltGr, which some keyboards need to type "/" at all.
 */
const useSlashFocus = (input: React.RefObject<HTMLInputElement | null>) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const altGr = event.getModifierState("AltGraph");
      const modified = !altGr && (event.ctrlKey || event.altKey);
      if (event.key !== "/" || modified || event.metaKey || isTypingTarget(event.target)) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [input]);
};

/**
 * The term in the field and in the address. The address follows a pause in typing, or Enter at
 * once; typing on the search page replaces the address instead of adding a step for every pause.
 * Back, Forward or a link put their term into the field.
 */
const useSearchTerm = () => {
  const navigate = useNavigate();
  const { pathname, searchStr } = useLocation();
  const onSearchPage = pathname === "/search";
  const term = onSearchPage ? searchTermOf(searchStr) : "";
  const [value, setValue] = useState(term);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The term this field last put into the address; any other came from Back, Forward or a link.
  const sent = useRef(term);

  useEffect(() => {
    if (term === sent.current) return;
    sent.current = term;
    clearTimeout(timer.current);
    setValue(term);
  }, [term]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (next: string, delay: number) => {
    clearTimeout(timer.current);
    if (!onSearchPage && !isSearchable(next)) return;
    timer.current = setTimeout(() => {
      sent.current = next;
      void navigate({ href: searchHref(next), replace: onSearchPage });
    }, delay);
  };
  return { value, setValue, search };
};

/** The search in the head of the file pages; the term lives in the address (/search?q=…). */
export const SearchField = () => {
  const { value, setValue, search } = useSearchTerm();
  const input = useRef<HTMLInputElement>(null);
  useSlashFocus(input);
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
        onChange={(event) => {
          setValue(event.target.value);
          // A word still being composed (Japanese, Chinese, …) is searched once it is confirmed.
          if (!(event.nativeEvent as InputEvent).isComposing) search(event.target.value, DELAY_MS);
        }}
        onCompositionEnd={(event) => search(event.currentTarget.value, DELAY_MS)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) search(event.currentTarget.value, 0);
        }}
        aria-label={m.search_field_label()}
        aria-keyshortcuts="/"
        placeholder={m.search_field_placeholder()}
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={200}
        className="h-11 w-full rounded-md border border-[var(--border)] bg-[var(--background)] pr-10 pl-9 text-sm outline-none placeholder:text-[var(--muted-foreground)] focus:border-[var(--foreground)] sm:h-9"
      />
      {/* The key only where there is a keyboard to press it on. */}
      <kbd
        aria-hidden
        title={m.search_field_key_hint()}
        data-testid="search-key-hint"
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded border border-[var(--border)] px-1.5 font-sans text-xs text-[var(--muted-foreground)] [@media(hover:none)]:hidden"
      >
        /
      </kbd>
    </search>
  );
};
