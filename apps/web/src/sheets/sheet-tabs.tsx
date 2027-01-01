import type { SheetCommands, SheetTab } from "@schreibzeug/editor-core";
import { EllipsisVertical, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { FOCUS_RING_INSIDE } from "../ui/focus-ring";
import { Input } from "../ui/input";
import { MenuButton } from "../ui/menu";
import { moveFocus } from "../ui/menu-keys";
import { isHostPageFocused, useClickFocus } from "../ui/return-focus";

export type SheetTabsProps = {
  sheets: SheetTab[];
  active: number;
  commands: SheetCommands | null;
  /** Nur ansehen, oder die Engine ist ausgefallen: Blätter wechseln, sonst nichts. */
  readOnly: boolean;
};

/**
 * Die Reiter der sichtbaren Blätter; der des gezeigten Blatts bleibt im Bild, auch auf einem Handy, und solange der
 * Fokus in der Leiste ist, der mit dem Fokus. Für Tab ein einziger Halt, auf dem gezeigten Blatt: Pfeiltasten, Pos1
 * und Ende gehen durch die Reiter, erst Enter oder die Leertaste wechselt das Blatt
 * (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/, „manual activation“).
 */
const TabList = ({
  sheets,
  active,
  commands,
  onRename,
}: Pick<SheetTabsProps, "sheets" | "active" | "commands"> & { onRename: () => void }) => {
  const visible = sheets.map((sheet, index) => ({ ...sheet, index })).filter((sheet) => !sheet.hidden);
  const bar = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLButtonElement>(null);
  /** Die `id` des Blatts, nicht seine Stelle: Löscht jemand anderes ein Blatt davor, bleibt der Fokus auf seinem Blatt. */
  const [focused, setFocused] = useState<string | null>(null);
  const stop = visible.some(({ id }) => id === focused) ? focused : sheets[active]?.id;
  // Nur die Leiste scrollen: `scrollIntoView` bewegte in einem niedrigen Fenster auch die Seite.
  // biome-ignore lint/correctness/useExhaustiveDependencies: ein anderer Reiter oder andere Namen
  useEffect(() => {
    const [list, tab] = [bar.current, shown.current];
    if (!list || !tab) return;
    // Ein Reiter mit Fokus kann verschwinden, ohne ein `blur` zu melden: Jemand anderes löscht das Blatt.
    const isLost = focused !== null && focused !== stop && document.activeElement === document.body;
    if (isLost && !isHostPageFocused()) tab.focus({ focusVisible: true });
    // Meldet sich gleich einmal und danach, wenn sich die Breite ändert, etwa beim Drehen des Handys.
    const width = new ResizeObserver(() => {
      const [view, box] = [list.getBoundingClientRect(), tab.getBoundingClientRect()];
      // Ein Reiter, der breiter ist als die Leiste, zeigt seinen Anfang.
      list.scrollLeft += Math.min(
        Math.floor(box.left - view.left),
        Math.max(0, Math.ceil(box.right - view.right)),
      );
    });
    width.observe(list);
    return () => width.disconnect();
  }, [stop, visible.map(({ name }) => name).join("\n")]);

  // Nur die Reiter scrollen: Eine scrollende Leiste schnitte das Menü daneben ab.
  return (
    <div
      ref={bar}
      role="tablist"
      aria-label={m.sheet_tabs_tabs()}
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto"
      // Verliert nur das Fenster den Fokus, bekommt der Reiter ihn bei der Rückkehr wieder.
      onBlur={({ target }) => document.activeElement !== target && setFocused(null)}
      onKeyDown={(event) => {
        // Mit Alt gehört der Pfeil dem Browser („Zurück“).
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const tabs = [...event.currentTarget.querySelectorAll("button")];
        if (moveFocus(event.key, tabs, "horizontal")) event.preventDefault();
      }}
    >
      {visible.map(({ id, name, index }) => (
        <button
          key={id}
          ref={id === stop ? shown : undefined}
          type="button"
          role="tab"
          aria-selected={index === active}
          tabIndex={id === stop ? 0 : -1}
          // Auch bei der Maus: Sonst rückte die Leiste ihr den Reiter zwischen Drücken und Loslassen weg, zurück zum
          // gezeigten Blatt.
          onFocus={() => setFocused(id)}
          disabled={!commands}
          onClick={() => commands?.show(index)}
          onDoubleClick={() => index === active && onRename()}
          className={`h-8 rounded-md px-3 text-sm whitespace-nowrap text-[var(--muted-foreground)] hover:bg-[var(--muted)] aria-selected:bg-[var(--muted)] aria-selected:font-medium aria-selected:text-[var(--foreground)] ${FOCUS_RING_INSIDE}`}
        >
          {name}
        </button>
      ))}
    </div>
  );
};

/** The sheets of the workbook under the grid: switch, add, rename and delete, as Excel's tabs. */
export const SheetTabs = ({ sheets, active, commands, readOnly }: SheetTabsProps) => {
  const [renaming, setRenaming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const locked = !commands || readOnly;
  const clickFocus = useClickFocus();

  return (
    <nav
      {...clickFocus}
      data-region="sheets"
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
      <TabList
        sheets={sheets}
        active={active}
        commands={commands}
        onRename={() => !locked && setRenaming(true)}
      />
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
