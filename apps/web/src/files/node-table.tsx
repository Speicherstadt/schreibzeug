import type { FileNode } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import { type ReactNode, type Ref, useImperativeHandle, useRef, useState } from "react";
import { useFiles } from "../api/context";
import { formatChanged, formatSize, isEditable, kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import { FileBadge } from "./file-badge";
import { COLUMN_LABELS, NodeTableHead } from "./node-table-head";
import { SERVER_SORT, type Sort, type SortList, sortNodes, sortStorage } from "./sort";
import { TableMessages, useTableMessages } from "./table-messages";
import { type TableContext, TableNotice } from "./table-notice";

export type NodeTableProps<N extends FileNode> = {
  nodes: N[];
  /** The buttons at the end of a row; with a mouse, shown on hover and focus. */
  actions: (node: N) => ReactNode;
  /** A second line under the name, e.g. who shared it. */
  detail?: (node: N) => ReactNode;
  /** Nodes in the trash are listed, not opened. */
  openable?: boolean;
  empty: ReactNode;
  /** Which list it is: each remembers its own order in the browser (sort.ts). */
  list: SortList;
  /** Damit meldet eine Seite über der Tabelle, was die ganze Liste betrifft („Papierkorb leeren“, Anlegen). */
  messages?: Ref<TableContext>;
};

/** The order chosen for `list`, or the server's, and how to choose another one. */
const useSort = (list: SortList) => {
  const [sort, setSort] = useState<Sort | null>(() => sortStorage(list).read() ?? SERVER_SORT[list]);
  const choose = (next: Sort) => {
    setSort(next);
    sortStorage(list).write(next);
  };
  return [sort, choose] as const;
};

const sortedText = ({ column, direction }: Sort): string =>
  (direction === "asc" ? m.node_table_sorted_asc : m.node_table_sorted_desc)({
    column: COLUMN_LABELS[column](),
  });

const NodeName = ({ node, openable }: { node: FileNode; openable: boolean }) => {
  const { commands } = useFiles();
  const className = "truncate font-medium text-[var(--foreground)] no-underline hover:underline";
  if (!openable) return <span className="truncate font-medium">{node.name}</span>;
  if (node.kind === "folder") {
    return (
      <Link to="/folders/$folderId" params={{ folderId: node.id }} className={className}>
        {node.name}
      </Link>
    );
  }
  if (isEditable(node)) {
    return (
      <Link to="/edit/$fileId" params={{ fileId: node.id }} className={className}>
        {node.name}
      </Link>
    );
  }
  return (
    <a href={commands.contentUrl(node.id)} download={node.name} className={className}>
      {node.name}
    </a>
  );
};

/**
 * Folders and files as a table: name, last change, size, and the row's actions. The heads sort it;
 * one live region above it, there before anything changes, says the new order and what a row's
 * action did (table-messages.tsx).
 */
export const NodeTable = <N extends FileNode>({
  nodes,
  actions,
  detail,
  openable = true,
  empty,
  list,
  messages,
}: NodeTableProps<N>) => {
  const [sort, setSort] = useSort(list);
  const body = useRef<HTMLTableSectionElement>(null);
  const emptyNote = useRef<HTMLDivElement>(null);
  const sorted = sortNodes(nodes, sort);
  const { notice, failure, dismiss, context } = useTableMessages(sorted, list, body, emptyNote);
  useImperativeHandle(messages, () => context);
  const onSort = (next: Sort) => {
    setSort(next);
    context.announce({ text: sortedText(next), look: "said" });
  };
  return (
    <TableNotice.Provider value={context}>
      <TableMessages notice={notice} failure={failure} onDismiss={dismiss} />
      {nodes.length === 0 ? (
        <div
          data-testid="node-table-empty"
          ref={emptyNote}
          tabIndex={-1}
          className="py-16 text-center outline-none text-sm text-[var(--muted-foreground)] [overflow-wrap:anywhere]"
        >
          {empty}
        </div>
      ) : (
        <table
          className="w-full table-fixed border-collapse text-sm [@media(min-height:320px)]:[&_:is(a,button)]:scroll-mt-28 [@media(min-height:320px)]:@max-[21rem]:[&_:is(a,button)]:scroll-mt-36"
          data-testid="node-table"
        >
          <NodeTableHead sort={sort} onSort={onSort} />
          <tbody ref={body}>
            {sorted.map((node) => (
              <NodeRow key={node.id} node={node} actions={actions} detail={detail} openable={openable} />
            ))}
          </tbody>
        </table>
      )}
    </TableNotice.Provider>
  );
};

const NodeRow = <N extends FileNode>({
  node,
  actions,
  detail,
  openable,
}: {
  node: N;
  actions: (node: N) => ReactNode;
  detail: ((node: N) => ReactNode) | undefined;
  openable: boolean;
}) => (
  <tr
    data-node={node.name}
    data-id={node.id}
    className="group border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--muted)]/60"
  >
    <td className="py-2 pl-2">
      <span className="flex min-w-0 items-center gap-3">
        <FileBadge kind={kindOf(node)} />
        <span className="flex min-w-0 flex-col">
          <NodeName node={node} openable={openable} />
          {detail && <span className="truncate text-xs text-[var(--muted-foreground)]">{detail(node)}</span>}
        </span>
      </span>
    </td>
    <td className="hidden py-2 text-[var(--muted-foreground)] @xl:table-cell">
      {formatChanged(node.trashedAt ?? node.updatedAt)}
    </td>
    <td className="hidden py-2 text-right text-[var(--muted-foreground)] tabular-nums @2xl:table-cell">
      {node.kind === "folder" ? "–" : formatSize(node.size)}
    </td>
    <td className="py-2 pr-2">
      <span className="flex justify-end gap-1 opacity-100 @max-2xs:flex-col @max-2xs:items-end transition-opacity [@media(hover:hover)]:sm:opacity-0 [@media(hover:hover)]:sm:group-focus-within:opacity-100 [@media(hover:hover)]:sm:group-hover:opacity-100">
        {actions(node)}
      </span>
    </td>
  </tr>
);
