import type { TextCommands } from "@schreibzeug/editor-core";
import { Table } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { type MenuItem, MenuList } from "../ui/menu";
import { keepInWindow, popoverPanel, usePopover } from "../ui/use-popover";

const GRID = { columns: 8, rows: 6 };

/** In forced colours the browser's focus ring has the colour of the filled cell; there it lies inside, in the text's. */
const CHOSEN =
  "border-[var(--docx)] bg-[var(--docx-muted)] forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:-outline-offset-4 forced-colors:focus-visible:outline-[HighlightText]";

type Size = { columns: number; rows: number };

/** Word's way to insert a table: point at the size in a grid, click. */
export const SizeGrid = ({ onPick }: { onPick: (size: Size) => void }) => {
  const [hover, setHover] = useState<Size>({ columns: 1, rows: 1 });
  return (
    <div className="flex flex-col gap-2">
      <div
        className="grid gap-0.5"
        style={{ gridTemplateColumns: `repeat(${GRID.columns}, minmax(0, 1.25rem))` }}
        onPointerLeave={() => setHover({ columns: 1, rows: 1 })}
      >
        {Array.from({ length: GRID.rows }, (_, row) =>
          Array.from({ length: GRID.columns }, (_, column) => {
            const size = { columns: column + 1, rows: row + 1 };
            const inside = size.columns <= hover.columns && size.rows <= hover.rows;
            return (
              <button
                key={`${size.columns}x${size.rows}`}
                type="button"
                aria-label={m.table_menu_cell(size)}
                onPointerEnter={() => setHover(size)}
                onFocus={() => setHover(size)}
                onClick={() => onPick(size)}
                className={`h-5 w-full rounded-sm border ${inside ? CHOSEN : "border-[var(--border)] bg-[var(--background)]"}`}
              />
            );
          }),
        )}
      </div>
      <span className="text-center text-xs text-[var(--muted-foreground)] tabular-nums">
        {m.table_menu_size(hover)}
      </span>
    </div>
  );
};

/** Rows, columns and the table itself: for the toolbar button, the menus and the context menu. */
export const tableActions = (run: (action: (commands: TextCommands) => void) => void): MenuItem[][] => [
  [
    { label: m.table_menu_insert_row_above(), onSelect: () => run((c) => c.addRow("above")) },
    { label: m.table_menu_insert_row_below(), onSelect: () => run((c) => c.addRow("below")) },
    { label: m.table_menu_insert_column_left(), onSelect: () => run((c) => c.addColumn("left")) },
    { label: m.table_menu_insert_column_right(), onSelect: () => run((c) => c.addColumn("right")) },
  ],
  [
    { label: m.table_menu_delete_row(), onSelect: () => run((c) => c.deleteRow()), danger: true },
    { label: m.table_menu_delete_column(), onSelect: () => run((c) => c.deleteColumn()), danger: true },
    { label: m.table_menu_delete_table(), onSelect: () => run((c) => c.deleteTable()), danger: true },
  ],
];

export type TableMenuProps = { inTable: boolean; disabled: boolean; commands: TextCommands | null };

/**
 * One button for tables: outside a table it inserts one, inside it offers rows and columns, as the
 * context Word shows changes with the cursor.
 */
export const TableMenu = ({ inTable, disabled, commands }: TableMenuProps) => {
  const { open, toggle, close, ref } = usePopover();
  const insert = (columns: number, rows: number) => {
    commands?.insertTable(columns, rows);
    close();
  };

  return (
    <div ref={ref} className="relative">
      <Button
        variant="toggle"
        aria-label={m.table_menu_table()}
        aria-haspopup="true"
        aria-expanded={open}
        aria-pressed={inTable}
        disabled={disabled}
        onClick={toggle}
      >
        <Table size={16} />
      </Button>
      {open && (
        <div ref={keepInWindow} data-panel className={popoverPanel}>
          {inTable ? (
            <MenuList
              label={m.table_menu_edit_table()}
              groups={tableActions((action) => commands && action(commands))}
              onDone={close}
            />
          ) : (
            <SizeGrid onPick={({ columns, rows }) => insert(columns, rows)} />
          )}
        </div>
      )}
    </div>
  );
};
