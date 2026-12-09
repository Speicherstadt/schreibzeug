import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { Ref } from "react";
import { m } from "../paraglide/messages";
import { TOUCH_SIZE } from "../ui/button";
import { MenuButton } from "../ui/menu";
import { SelectBox } from "./select-box";
import { ariaSortOf, nextSort, SORT_COLUMNS, type Sort, type SortColumn } from "./sort";

export const COLUMN_LABELS: Record<SortColumn, () => string> = {
  name: m.node_table_name,
  changed: m.node_table_changed,
  size: m.node_table_size,
};

type HeadProps = { sort: Sort | null; onSort: (sort: Sort) => void };

const Arrow = ({ sort, column }: { sort: Sort | null; column: SortColumn }) => {
  if (sort?.column !== column)
    return (
      <ArrowUpDown
        size={13}
        aria-hidden
        className="opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60"
      />
    );
  return sort.direction === "asc" ? <ArrowUp size={13} aria-hidden /> : <ArrowDown size={13} aria-hidden />;
};

/**
 * A column's head as a button (WAI-ARIA APG, sortable table): a click or Enter turns the order,
 * `aria-sort` says which column it is and which way.
 */
const SortHeader = ({
  column,
  sort,
  onSort,
  className,
}: HeadProps & { column: SortColumn; className: string }) => (
  <th aria-sort={ariaSortOf(sort, column)} className={`py-1 font-medium ${className}`}>
    <button
      type="button"
      onClick={() => onSort(nextSort(sort, column))}
      className={`group/sort inline-flex h-8 items-center gap-1 rounded-md px-1 hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--foreground)] ${TOUCH_SIZE} ${
        sort?.column === column ? "text-[var(--foreground)]" : ""
      } ${column === "size" ? "-mr-1 flex-row-reverse" : column === "changed" ? "-ml-1" : ""}`}
    >
      {COLUMN_LABELS[column]()}
      <Arrow sort={sort} column={column} />
    </button>
  </th>
);

/** "Sortieren: Größe, absteigend", or only "Sortieren" while the list is in the server's order. */
const sortLabel = (sort: Sort | null): string =>
  sort
    ? (sort.direction === "asc" ? m.node_table_sort_asc : m.node_table_sort_desc)({
        column: COLUMN_LABELS[sort.column](),
      })
    : m.node_table_sort();

/**
 * On a phone the date and the size have no column: the order is chosen from a menu, the column
 * first and then the direction. The button shows the order, as the hidden heads cannot.
 */
const SortMenu = ({ sort, onSort }: HeadProps) => {
  const column = sort?.column ?? "name";
  return (
    <MenuButton
      label={sortLabel(sort)}
      variant="ghost"
      touch
      align="right"
      groups={[
        SORT_COLUMNS.map((each) => ({
          label: COLUMN_LABELS[each](),
          checked: sort?.column === each,
          onSelect: () => {
            if (sort?.column !== each) onSort(nextSort(sort, each));
          },
        })),
        (["asc", "desc"] as const).map((direction) => ({
          label: direction === "asc" ? m.node_table_ascending() : m.node_table_descending(),
          checked: sort?.direction === direction,
          onSelect: () => onSort({ column, direction }),
        })),
      ]}
    >
      {sort ? (
        <>
          <span className="text-xs">{COLUMN_LABELS[sort.column]()}</span>
          {sort.direction === "asc" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
        </>
      ) : (
        <ArrowUpDown size={15} />
      )}
    </MenuButton>
  );
};

/** The box in the head of a table whose rows can be selected: all, some or none of them. */
export type HeadSelect = {
  state: "all" | "some" | "none";
  onChange: () => void;
  ref: Ref<HTMLInputElement>;
};

/**
 * The heads of the table: the box for all rows where they can be selected; name, last change and
 * size sort the list; the last one holds the actions.
 */
export const NodeTableHead = ({ sort, onSort, select }: HeadProps & { select: HeadSelect | null }) => (
  <thead>
    <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted-foreground)]">
      {select && (
        <th className="w-10 py-1 pl-1 font-normal max-sm:w-12">
          <SelectBox
            ref={select.ref}
            label={m.selection_all()}
            checked={select.state === "all"}
            indeterminate={select.state === "some"}
            onChange={select.onChange}
          />
        </th>
      )}
      <SortHeader column="name" sort={sort} onSort={onSort} className="pl-1" />
      <SortHeader column="changed" sort={sort} onSort={onSort} className="hidden w-40 sm:table-cell" />
      <SortHeader
        column="size"
        sort={sort}
        onSort={onSort}
        className="hidden w-24 text-right sm:table-cell"
      />
      <th className="w-28 py-1 pr-2 sm:w-48">
        <span className="sr-only">{m.node_table_actions()}</span>
        <span className="flex justify-end font-normal text-[var(--foreground)] sm:hidden">
          <SortMenu sort={sort} onSort={onSort} />
        </span>
      </th>
    </tr>
  </thead>
);
