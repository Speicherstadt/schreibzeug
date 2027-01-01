import type { SheetCommands, SheetOutcome, SheetState, SheetTab } from "@schreibzeug/editor-core";
import { EllipsisVertical, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { fieldProps } from "../api/input-error";
import { useInputError } from "../api/use-input-error";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { FOCUS_RING_INSIDE } from "../ui/focus-ring";
import { Input } from "../ui/input";
import { MenuButton } from "../ui/menu";
import { moveFocus } from "../ui/menu-keys";
import { isHostPageFocused, useClickFocus } from "../ui/return-focus";
import { useLate } from "../ui/use-late";

export type SheetTabsProps = {
  state: Pick<SheetState, "sheets" | "activeSheet">;
  changes: SheetChanges;
  /** Nur ansehen, oder die Engine ist ausgefallen: Blätter wechseln, sonst nichts. */
  readOnly: boolean;
};

type SheetChanges = {
  commands: SheetCommands | null;
  /** Fügt ein Blatt hinzu; null, solange es nicht geht. */
  add: (() => void) | null;
  /** Führt `command` aus, nie zwei zugleich; null, wenn schon einer wartet. */
  during: (command: () => Promise<SheetOutcome>) => Promise<SheetOutcome | null>;
  isWaiting: boolean;
  /** Sagt kurz, warum etwas nicht ging. */
  notify: (text: string) => void;
};

/**
 * Die Befehle an den Blättern; hinzufügen kann man eines aus der Leiste und dem Menü. Zu zweit warten sie manchmal
 * einige Sekunden (editor-core sheet-lock.ts), und ein zweiter Klick soll dann nichts doppelt tun.
 */
export const useSheetChanges = (
  commands: SheetCommands | null,
  notify: (text: string) => void,
): SheetChanges => {
  const [isWaiting, setIsWaiting] = useState(false);
  const during = async (command: () => Promise<SheetOutcome>) => {
    if (isWaiting) return null;
    setIsWaiting(true);
    const outcome = await command();
    setIsWaiting(false);
    return outcome;
  };
  const add = async ({ add }: SheetCommands) => {
    if ((await during(add)) === "locked") notify(m.sheet_tabs_add_locked());
  };
  return {
    commands,
    add: commands && !isWaiting ? () => void add(commands) : null,
    during,
    isWaiting,
    notify,
  };
};

/** Die Live-Region bleibt immer da, sonst sagte ein Screenreader den Text nicht an (WCAG 4.1.3). */
const WaitingNote = ({ isWaiting }: { isWaiting: boolean }) => (
  <p role="status" className="m-0 text-xs text-[var(--muted-foreground)] empty:sr-only">
    {useLate(isWaiting) && m.sheet_tabs_waiting()}
  </p>
);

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
}: {
  sheets: SheetTab[];
  active: number;
  commands: SheetCommands | null;
  onRename: () => void;
}) => {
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
export const SheetTabs = ({ state, changes, readOnly }: SheetTabsProps) => {
  const { sheets, activeSheet: active } = state;
  const { commands, add, during, isWaiting, notify } = changes;
  const [renaming, setRenaming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const locked = !commands || readOnly;
  const clickFocus = useClickFocus();
  // Kommt ein wartendes Blatt, zeigt die Engine es, und der Dialog gälte dann diesem.
  const openRename = () => !locked && !isWaiting && setRenaming(true);
  const remove = async () => {
    if (!commands || locked) return;
    const outcome = await during(commands.remove);
    if (outcome === "invalid") setProblem(m.sheet_tabs_last_sheet());
    else if (outcome === "protected") setProblem(m.sheet_tabs_protected());
    // Kommt erst nach einigen Sekunden; ein Dialog unterbräche, was die Person inzwischen tut.
    else if (outcome === "locked") notify(m.sheet_tabs_delete_locked());
  };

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
        busy={isWaiting}
        onClick={() => add?.()}
      >
        <Plus size={16} />
      </Button>
      <TabList sheets={sheets} active={active} commands={commands} onRename={openRename} />
      <MenuButton
        label={m.sheet_tabs_menu()}
        variant="ghost"
        up
        disabled={locked}
        groups={[
          [{ label: m.common_rename(), disabled: isWaiting, onSelect: openRename }],
          [{ label: m.common_delete(), danger: true, disabled: isWaiting, onSelect: () => void remove() }],
        ]}
      >
        <EllipsisVertical size={16} />
      </MenuButton>
      <div className="shrink-0">
        <WaitingNote isWaiting={isWaiting} />
      </div>
      <RenameDialog
        open={renaming && !locked}
        sheet={sheets[active]}
        onRename={async (name, signal) => (await commands?.rename(name, signal)) ?? "locked"}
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

const RENAME_ERRORS: Record<Exclude<SheetOutcome, "done">, () => string> = {
  invalid: m.sheet_tabs_rename_error,
  locked: m.sheet_tabs_rename_locked,
  protected: m.sheet_tabs_protected,
};

type RenameFormProps = {
  name: string;
  /** `signal`: Die Person will nicht länger darauf warten. */
  onRename: (name: string, signal: AbortSignal) => Promise<SheetOutcome>;
  onClose: () => void;
};

const RenameDialog = ({
  open,
  sheet,
  onRename,
  onClose,
}: Omit<RenameFormProps, "name"> & { open: boolean; sheet: SheetTab | undefined }) => (
  <Dialog open={open} title={m.sheet_tabs_rename_title()} onClose={onClose}>
    {/* Nach dem Blatt, nicht nach dem Namen: Benennt jemand anderes es um, bleibt stehen, was hier getippt ist. */}
    <RenameForm key={sheet?.id} name={sheet?.name ?? ""} onRename={onRename} onClose={onClose} />
  </Dialog>
);

const RenameForm = ({ name, onRename, onClose }: RenameFormProps) => {
  const [value, setValue] = useState(name);
  const { error, fail, clear } = useInputError();
  const [waiting, setWaiting] = useState<AbortController | null>(null);
  // Auch wenn der Dialog zugeht, sonst hieße das Blatt nach „Abbrechen“ doch noch anders.
  useEffect(() => () => waiting?.abort(), [waiting]);
  const submit = async () => {
    const attempt = new AbortController();
    setWaiting(attempt);
    const outcome = await onRename(value, attempt.signal);
    if (attempt.signal.aborted) return;
    setWaiting(null);
    if (outcome === "done") onClose();
    else fail({ message: RENAME_ERRORS[outcome](), input: outcome === "invalid" });
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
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
            clear();
            setWaiting(null);
          }}
          {...fieldProps(error, "sheet-name-error")}
        />
      </label>
      {error && (
        <p
          key={error.attempt}
          id="sheet-name-error"
          role="alert"
          className="m-0 text-sm text-[var(--danger)]"
        >
          {error.message}
        </p>
      )}
      {/* Auf dem Handy steht der Hinweis über den Knöpfen. */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <WaitingNote isWaiting={waiting !== null} />
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" type="submit" busy={waiting !== null}>
            {m.common_rename()}
          </Button>
        </div>
      </div>
    </form>
  );
};
