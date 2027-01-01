import { SEARCH_LIMIT } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { rootLabel, useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { useNotLoaded } from "../ui/not-loaded";
import { NodeActions } from "./node-actions";
import { NodeTable } from "./node-table";
import { ListFailure, PageHeader } from "./page";
import { isSearchable, placeOf, renamableHere, searchStatus } from "./search";

/**
 * Where a hit lies. Cut at its start when it is too long, so the folder at its end stays in view:
 * right to left for the box, the text inside still left to right.
 */
const Place = ({ text }: { text: string }) => (
  <span dir="rtl" className="block truncate text-left" data-testid="search-place">
    <bdi dir="ltr">{text}</bdi>
  </span>
);

/** Files and folders whose name contains `term`, each with the folder it lies in. */
export const SearchPage = ({ term }: { term: string }) => {
  const { queries, info } = useFiles();
  const trimmed = term.trim();
  const searchable = isSearchable(trimmed);
  const results = useQuery({ ...queries.search(trimmed), enabled: searchable });
  // Treffer zum Begriff davor sind nicht die gesuchten: Ohne Netz kämen die neuen nie.
  const asked = { ...results, data: results.isPlaceholderData ? undefined : results.data };
  const missing = useNotLoaded(asked, undefined, trimmed) !== null && asked.data === undefined;
  // While the next search loads, the earlier hits stay, marked as stale (api/files.ts keepPreviousData).
  const loading = searchable && !missing && (results.isPending || results.isPlaceholderData);
  const labels = { own: rootLabel(info), shared: m.shell_shared() };
  const title = searchable ? m.search_page_title({ term: trimmed }) : m.search_page_title_empty();
  // Scheitert nur das Neuladen, bleiben die Treffer stehen, mit der Bestätigung der Aktion davor.
  const found = searchable && !missing ? results.data : undefined;
  // One more than SEARCH_LIMIT only says that the server cut the list (apps/server/src/files/search.ts).
  const hits = found?.slice(0, SEARCH_LIMIT);
  return (
    <section className="flex flex-col gap-4" aria-label={title}>
      <PageHeader title={title} />
      {/* Always there, so a screen reader announces each change (WCAG 4.1.3). */}
      <p
        role="status"
        data-testid="search-status"
        className="-mt-2 m-0 text-sm text-[var(--muted-foreground)]"
      >
        {results.isError || (searchable && missing)
          ? ""
          : searchStatus({ searchable, loading, count: found?.length })}
      </p>
      {searchable && <ListFailure query={asked} of={trimmed} />}
      {/* Auch ohne Treffer: Ging der letzte gerade weg, sind Fokus und Bestätigung in der Tabelle. */}
      {hits && (
        <div
          data-testid="search-results"
          aria-busy={loading}
          className={`flex flex-col gap-4 transition-opacity ${loading ? "opacity-60" : ""}`}
        >
          <NodeTable
            nodes={hits}
            actions={(node) => <NodeActions node={node} renamable={renamableHere(node)} />}
            detail={(node) => <Place text={placeOf(node, labels)} />}
            // Solange die Suche lädt, gehört die leere Liste noch zum Begriff davor.
            empty={loading ? null : m.search_page_no_name({ term: trimmed })}
            list="search"
          />
        </div>
      )}
    </section>
  );
};
