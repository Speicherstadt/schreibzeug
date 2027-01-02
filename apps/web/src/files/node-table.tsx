import type { FileNode } from "@schreibzeug/files-api";
import { type KeyboardEvent, type ReactNode, type Ref, useImperativeHandle, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { isBehindDialog } from "../ui/return-focus";
import { NodeRow, type RowSelect } from "./node-row";
import { COLUMN_LABELS, type HeadSelect, NodeTableHead } from "./node-table-head";
import { RowMenu, useRowMenuState } from "./row-menu";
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
  /** Nodes in the trash are listed, not opened, and have no menu. */
  openable?: boolean;
  empty: ReactNode;
  /** Which list it is: each remembers its own order in the browser (sort.ts). */
  list: SortList;
  /** Damit meldet eine Seite über der Tabelle, was die ganze Liste betrifft („Papierkorb leeren“, Anlegen). */
  messages?: Ref<TableContext>;
  /** Kästchen je Zeile und eine Leiste für alle gewählten: in einem Ordner, aus dem sie gemeinsam verschoben werden. */
  selectable?: boolean;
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

/** Escape und Strg+A gehören dem Menü oder Dialog, der gerade offen ist. */
const isForOverlay = ({ target }: KeyboardEvent) =>
  isBehindDialog() ||
  (target instanceof Element && target.closest('[role="menu"], [aria-expanded="true"]') !== null);

/** Was die Auswahl für Tabelle, Kopf und Zeilen heißt; die Zahl sagt die Zeile über der Tabelle. */
const useTableSelection = <N extends FileNode>(sorted: readonly N[], { announce }: TableContext) => {
  const selection = useSelection(
    sorted.map(({ id }) => id),
    (count) => announce({ look: "said", text: selectedText(count) }),
  );
  const selected = sorted.filter(({ id }) => selection.selected.has(id));
  const bar = useRef<HTMLDivElement>(null);
  const allBox = useRef<HTMLInputElement>(null);
  const clear = () => {
    // Mit der Auswahl geht die Leiste, und mit ihr der Fokus, der darin lag.
    if (bar.current?.contains(document.activeElement)) allBox.current?.focus();
    selection.clear();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (isForOverlay(event) || !(event.target instanceof Element)) return;
    if (event.key === "Escape" && selected.length > 0) clear();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      // Die Leiste legt sich über die Köpfe: Stand der Fokus dort, geht er an das Kästchen, das bleibt.
      if (event.target.closest("thead")) allBox.current?.focus();
      selection.all();
    }
  };
  const head: HeadSelect = {
    state: selected.length === 0 ? "none" : selected.length === sorted.length ? "all" : "some",
    onChange: selection.everyOrNone,
    ref: allBox,
  };
  const rowOf = (node: N): RowSelect => {
    const checked = selection.selected.has(node.id);
    return {
      checked,
      onCheck: (next, shift) => selection.check(node.id, next, shift),
      dragging: () => (checked ? selected : [node]),
    };
  };
  return { selected, bar, clear, onKeyDown, head, rowOf };
};

/**
 * Folders and files as a table: name, last change, size, and the row's actions. The heads sort it;
 * one live region above it, there before anything changes, says the new order, what a row's
 * action did and how many rows are selected (table-messages.tsx).
 */
export const NodeTable = <N extends FileNode>({
  nodes,
  actions,
  detail,
  openable = true,
  empty,
  list,
  messages,
  selectable = false,
}: NodeTableProps<N>) => {
  const [sort, setSort] = useSort(list);
  const body = useRef<HTMLTableSectionElement>(null);
  const emptyNote = useRef<HTMLDivElement>(null);
  const around = useRef<HTMLDivElement>(null);
  const sorted = sortNodes(nodes, sort);
  const { notice, failure, dismiss, context } = useTableMessages(sorted, list, body, emptyNote);
  useImperativeHandle(messages, () => context);
  const selection = useTableSelection(sorted, context);
  const menu = useRowMenuState();
  const onSort = (next: Sort) => {
    setSort(next);
    context.announce({ text: sortedText(next), look: "said" });
  };
  return (
    <TableNotice.Provider value={context}>
      <div ref={around}>
        <TableMessages notice={notice} failure={failure} onDismiss={dismiss} around={around} />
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
          <RowMenu value={menu}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Die Tasten kommen von den Knöpfen und Kästchen darin */}
            <div className="relative" onKeyDown={selectable ? selection.onKeyDown : undefined}>
              {selection.selected.length > 0 && (
                // Ohne eigene Höhe, damit keine Zeile rutscht: Sie liegt über den Köpfen neben dem Kästchen für alle und
                // haftet beim Scrollen oben, unter einer Meldung, die dort auch haftet. Große Schrift am Handy: Sie
                // bricht um und bekommt ihren Platz. Auf schmalen Seiten
                // scrollt sie neben einem Fehler mit, sonst bliebe der Liste keiner, außer der Fokus liegt in ihr.
                <div
                  ref={selection.bar}
                  className={`relative z-1 h-0 @max-2xs:h-auto [@media(min-height:20rem)]:sticky [@media(min-height:20rem)]:top-[var(--done,0.5rem)] ${failure ? "@max-[21rem]:not-focus-within:static!" : ""}`}
                >
                  <div className="absolute inset-x-0 top-0 ml-8 max-sm:ml-[44px] @max-2xs:static @max-2xs:ml-0">
                    <SelectionBar selected={selection.selected} onClear={selection.clear} />
                  </div>
                </div>
              )}
              {/* Ohne Abstand, was nach einem Mausklick den Fokus bekommt: Die Liste rückte sonst unter dem Zeiger weg. */}
              <table
                className="w-full table-fixed border-collapse text-sm [@media(min-height:20rem)]:[&_:is(a,button,input):not(:focus:not(:focus-visible))]:scroll-mt-[max(7rem,calc(var(--done,0px)+3.5rem))]"
                data-testid="node-table"
              >
                <NodeTableHead sort={sort} onSort={onSort} select={selectable ? selection.head : null} />
                <tbody ref={body}>
                  {sorted.map((node) => (
                    <NodeRow
                      key={node.id}
                      node={node}
                      actions={actions}
                      detail={detail}
                      openable={openable}
                      select={selectable ? selection.rowOf(node) : null}
                      showMenu={(at, back) => menu.show({ id: node.id, at, back })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </RowMenu>
        )}
      </div>
    </TableNotice.Provider>
  );
};
