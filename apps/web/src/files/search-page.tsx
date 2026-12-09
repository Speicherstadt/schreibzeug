import { useQuery } from "@tanstack/react-query";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { NodeActions } from "./node-actions";
import { NodeTable } from "./node-table";
import { PageHeader, PageMessage } from "./page";
import { isSearchable, placeOf } from "./search";

/** Files and folders whose name contains `term`, each with the folder it lies in. */
export const SearchPage = ({ term }: { term: string }) => {
  const { queries, info } = useFiles();
  const trimmed = term.trim();
  const searchable = isSearchable(trimmed);
  const results = useQuery({ ...queries.search(trimmed), enabled: searchable });
  const labels = { own: rootLabel(info), shared: m.shell_shared() };
  const title = searchable ? m.search_page_title({ term: trimmed }) : m.search_page_title_empty();
  return (
    <section className="flex flex-col gap-4" aria-label={title}>
      <PageHeader title={title} />
      {!searchable && <PageMessage>{m.search_page_too_short()}</PageMessage>}
      {searchable && results.isPending && <PageMessage>{m.search_page_loading()}</PageMessage>}
      {searchable && results.isError && <PageMessage tone="error">{messageOf(results.error)}</PageMessage>}
      {searchable && results.data && (
        <NodeTable
          nodes={results.data}
          // Renaming needs the folder the node lies in; a node shared on its own has none to see.
          actions={(node) => (
            <NodeActions node={node} renamable={node.role === "owner" || node.path.length > 0} />
          )}
          detail={(node) => placeOf(node, labels)}
          empty={m.search_page_empty()}
        />
      )}
    </section>
  );
};
