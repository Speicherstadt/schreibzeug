import type { SheetCommands, SheetTab } from "@schreibzeug/editor-core";
import { EllipsisVertical, Plus } from "lucide-react";
import { useId, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { MenuButton } from "../ui/menu";

export type SheetTabsProps = {
  sheets: SheetTab[];
  active: number;
  commands: SheetCommands | null;
  /** Nur ansehen, oder die Engine ist ausgefallen: Blätter wechseln, sonst nichts. */
  readOnly: boolean;
};

/** The sheets of the workbook under the grid: switch, add, rename and delete, as Excel's tabs. */
export const SheetTabs = ({ sheets, active, commands, readOnly }: SheetTabsProps) => {
  const [renaming, setRenaming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const locked = !commands || readOnly;
  const visible = sheets.map((sheet, index) => ({ ...sheet, index })).filter((sheet) => !sheet.hidden);

  return (
    <nav
      aria-label={m.sheet_tabs_label()}
      className="flex h-10 shrink-0 items-center gap-1 border-t border-[var(--border)] bg-[var(--background)] px-2"
    >
      <Button
        variant="ghost"
        aria-label={m.sheet_tabs_add()}
        disabled={locked}
        onClick={() => commands?.add()}
      >
        <Plus size={16} />
      </Button>
      {/* Only the tabs scroll: a scrolling box would cut off the menu next to them. */}
      <div
        role="tablist"
        aria-label={m.sheet_tabs_tabs()}
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto"
      >
        {visible.map(({ name, index }) => (
          <button
            key={`${index}-${name}`}
            type="button"
            role="tab"
            aria-selected={index === active}
            disabled={!commands}
            onClick={() => commands?.show(index)}
            onDoubleClick={() => !locked && index === active && setRenaming(true)}
            className="h-8 rounded-md px-3 text-sm whitespace-nowrap text-[var(--muted-foreground)] hover:bg-[var(--muted)] aria-selected:bg-[var(--muted)] aria-selected:font-medium aria-selected:text-[var(--foreground)]"
          >
            {name}
          </button>
        ))}
      </div>
      <MenuButton
        label={m.sheet_tabs_menu()}
        variant="ghost"
        up
        disabled={locked}
        groups={[
          [{ label: m.common_rename(), onSelect: () => setRenaming(true) }],
          [
            {
              label: m.common_delete(),
              danger: true,
              onSelect: () => {
                if (!locked && !commands.remove()) setProblem(m.sheet_tabs_last_sheet());
              },
            },
          ],
        ]}
      >
        <EllipsisVertical size={16} />
      </MenuButton>
      <RenameDialog
        open={renaming && !locked}
        name={sheets[active]?.name ?? ""}
        onRename={(name) => commands?.rename(name) ?? false}
        onClose={() => setRenaming(false)}
      />
      <ProblemDialog problem={problem} onClose={() => setProblem(null)} />
    </nav>
  );
};

/** Warum sich das Blatt nicht löschen lässt; `problem` leer: geschlossen. */
const ProblemDialog = ({ problem, onClose }: { problem: string | null; onClose: () => void }) => {
  const id = useId();
  return (
    <Dialog open={problem !== null} title={m.sheet_tabs_delete_title()} describedBy={id} onClose={onClose}>
      <p id={id} className="m-0 text-sm">
        {problem}
      </p>
      <div className="flex justify-end">
        <Button variant="primary" onClick={onClose}>
          {m.common_ok()}
        </Button>
      </div>
    </Dialog>
  );
};

const RenameDialog = ({
  open,
  name,
  onRename,
  onClose,
}: {
  open: boolean;
  name: string;
  onRename: (name: string) => boolean;
  onClose: () => void;
}) => (
  <Dialog open={open} title={m.sheet_tabs_rename_title()} onClose={onClose}>
    <RenameForm key={name} name={name} onRename={onRename} onClose={onClose} />
  </Dialog>
);

const RenameForm = ({
  name,
  onRename,
  onClose,
}: {
  name: string;
  onRename: (name: string) => boolean;
  onClose: () => void;
}) => {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (onRename(value)) onClose();
        else setError(m.sheet_tabs_rename_error());
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">{m.sheet_tabs_name()}</span>
        <Input
          autoFocus
          value={value}
          maxLength={31}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          aria-invalid={error !== null}
          aria-describedby={error ? "sheet-name-error" : undefined}
        />
      </label>
      {error && (
        <p id="sheet-name-error" role="alert" className="m-0 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button variant="primary" type="submit">
          {m.common_rename()}
        </Button>
      </div>
    </form>
  );
};
