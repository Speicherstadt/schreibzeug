import type { FileNode } from "@schreibzeug/files-api";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { isTypingTarget } from "../lib/keys";
import { m } from "../paraglide/messages";
import { useBulkActions } from "./bulk-actions";
import { DragMove } from "./drag-move";
import { NodeRow, type RowSelect } from "./node-row";
import { COLUMN_LABELS, type HeadSelect, NodeTableHead } from "./node-table-head";
import { RowMenu, type RowMenuAt } from "./row-menu";
import { SelectionBar, selectedText } from "./selection-bar";
import { SERVER_SORT, type Sort, type SortList, sortNodes, sortStorage } from "./sort";
import { TableMessages, useTableMessages } from "./table-messages";
import { type TableContext, TableNotice } from "./table-notice";
import { useSelection } from "./use-selection";

export type NodeTableProps<N extends FileNode> = {
  nodes: N[];
  /** The buttons at the end of a row; with a mouse, shown on hover and focus. */
  actions: (node: N) => ReactNode;
  /** A second line under the name, e.g. who shared it. */
  detail?: (node: N) => ReactNode;
  /** Nodes in the trash are listed, not opened, and have no menu at the pointer. */
  openable?: boolean;
  empty: ReactNode;
  /** Which list it is: each remembers its own order in the browser (sort.ts). */
  list: SortList;
  /**
   * Rows with a box to select several, a bar for what to do with them, and dragging onto folders
   * (a folder of one's own, folder-page.tsx).
   */
  selectable?: boolean;
  /** Above the messages, inside the table's context: the path, whose links take dropped rows. */
  above?: ReactNode;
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

/** The menu of a row at the pointer; the focus goes back to where it was in the row. */
const useRowMenuAt = () => {
  const [at, setAt] = useState<(RowMenuAt & { back: HTMLElement | null }) | null>(null);
  const open = (id: string) => (x: number, y: number, back: HTMLElement | null) => setAt({ id, x, y, back });
  const close = () => {
    setAt(null);
    at?.back?.focus();
  };
  return { at, open, close };
};

/** Rows on their way to a folder; one drop moves them all (bulk-actions.ts). */
const useDragging = (move: (nodes: FileNode[], parentId: string | null) => Promise<void>) => {
  const [dragged, setDragged] = useState<FileNode[] | null>(null);
  return {
    dragged,
    start: setDragged,
    end: () => setDragged(null),
    drop: (nodes: FileNode[], parentId: string | null) => void move(nodes, parentId),
  };
};

/** Escape and Ctrl+A belong to a menu or a dialog that is open, and to a field being typed in. */
const ownKeys = (event: KeyboardEvent) =>
  isTypingTarget(event.target) ||
  (event.target instanceof Element && event.target.closest('[role="menu"], dialog') !== null);

/**
 * Folders and files as a table: name, last change, size, and the row's actions. The heads sort it;
 * one live region above it, there before anything changes, says the new order, what a row's
 * action did and how many rows are selected (table-messages.tsx).
 */
export const NodeTable = <N extends FileNode>(props: NodeTableProps<N>) => {
  const [sort, setSort] = useSort(props.list);
  const body = useRef<HTMLTableSectionElement>(null);
  const sorted = sortNodes(props.nodes, sort);
  const { notice, failure, dismiss, context } = useTableMessages(sorted, body);
  const onSort = (next: Sort) => {
    setSort(next);
    context.announce({ text: sortedText(next), look: "said" });
  };
  return (
    <TableNotice.Provider value={context}>
      <Rows {...props} sorted={sorted} sort={sort} onSort={onSort} body={body} context={context}>
        <TableMessages notice={notice} failure={failure} onDismiss={dismiss} />
      </Rows>
    </TableNotice.Provider>
  );
};

type RowsProps<N extends FileNode> = NodeTableProps<N> & {
  sorted: N[];
  sort: Sort | null;
  onSort: (sort: Sort) => void;
  body: RefObject<HTMLTableSectionElement | null>;
  context: TableContext;
  /** The messages, between the path and the selection bar. */
  children: ReactNode;
};

/** The table inside its messages' context, which the bar and the drops report to. */
const Rows = <N extends FileNode>({
  sorted,
  sort,
  onSort,
  body,
  context,
  actions,
  detail,
  openable = true,
  empty,
  selectable = false,
  above,
  children,
}: RowsProps<N>) => {
  const order = sorted.map((node) => node.id);
  const selection = useSelection(order, (count) =>
    context.announce({ look: "said", text: selectedText(count) }),
  );
  const selected = sorted.filter((node) => selection.selected.has(node.id));
  const menu = useRowMenuAt();
  const drag = useDragging(useBulkActions().move);
  const allBox = useRef<HTMLInputElement>(null);

  // The bar goes with the last selected rows (to the trash, into a folder); when it took the
  // focus with it, the keyboard goes on at the box for all rows.
  const count = selected.length;
  const before = useRef(count);
  useEffect(() => {
    const had = before.current;
    before.current = count;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (had > 0 && count === 0 && lost) allBox.current?.focus();
  }, [count]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!selectable || ownKeys(event)) return;
    if (event.key === "Escape" && count > 0) selection.clear();
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      selection.all();
    }
  };
  const head: HeadSelect | null = selectable
    ? {
        state: count === 0 ? "none" : count === sorted.length ? "all" : "some",
        onChange: selection.everyOrNone,
        ref: allBox,
      }
    : null;
  const selectOf = (node: N): RowSelect | null =>
    selectable
      ? {
          checked: selection.selected.has(node.id),
          onCheck: (checked, shift) => selection.check(node.id, checked, shift),
          onLongPress: () => selection.toggle(node.id),
          dragging: () =>
            selection.selected.has(node.id) ? selected.filter((each) => each.role === "owner") : [node],
          onDragStart: drag.start,
          onDragEnd: drag.end,
        }
      : null;

  return (
    <DragMove.Provider value={selectable ? drag : null}>
      <RowMenu.Provider value={{ at: menu.at, close: menu.close }}>
        {above}
        {children}
        {sorted.length === 0 ? (
          <div className="py-16 text-center text-sm text-[var(--muted-foreground)]">{empty}</div>
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the list (Ctrl+A, Escape) come from the controls inside
          <div onKeyDown={onKeyDown} className="flex flex-col gap-2">
            {count > 0 && <SelectionBar selected={selected} onClear={selection.clear} />}
            <table className="w-full table-fixed border-collapse text-sm" data-testid="node-table">
              <NodeTableHead sort={sort} onSort={onSort} select={head} />
              <tbody ref={body}>
                {sorted.map((node) => (
                  <NodeRow
                    key={node.id}
                    node={node}
                    actions={actions}
                    detail={detail}
                    openable={openable}
                    select={selectOf(node)}
                    onMenu={openable ? menu.open(node.id) : null}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </RowMenu.Provider>
    </DragMove.Provider>
  );
};
