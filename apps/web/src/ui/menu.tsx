import { Check } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, type ButtonProps, TOUCH_SIZE } from "./button";
import { moveFocus } from "./menu-keys";
import { keepInWindow, popoverPanel, usePopover } from "./use-popover";

export type MenuItem = {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  icon?: ReactNode;
  /** The keys that do the same, shown on the right ("Strg+B"). */
  shortcut?: string;
  disabled?: boolean;
  /** A setting that is on: a check mark in front. */
  checked?: boolean;
  /** One of several of which only one holds: what they choose (menu-choice.ts). */
  choice?: string;
};

const itemClass = (danger: boolean | undefined) =>
  `flex min-h-11 items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-[var(--muted)] disabled:pointer-events-none disabled:opacity-40 sm:min-h-8 ${danger ? "text-[var(--danger)]" : ""}`;

/** One entry: an action, or a setting with a check mark when `checked` is given. */
const Item = ({ item, marks, onDone }: { item: MenuItem; marks: boolean; onDone: () => void }) => {
  const { label, onSelect, danger, icon, shortcut, disabled, checked, choice } = item;
  const select = () => {
    onSelect();
    onDone();
  };
  const content = (
    <>
      {marks && (
        <span aria-hidden className="flex w-4 shrink-0 justify-center">
          {checked ? <Check size={14} /> : icon}
        </span>
      )}
      {/* The keys go under the label where both do not fit in one line (large type on a phone). */}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-8">
        <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{label}</span>
        {shortcut && <span className="ml-auto text-xs text-[var(--muted-foreground)]">{shortcut}</span>}
      </span>
    </>
  );
  const role =
    checked === undefined
      ? { role: "menuitem" }
      : { role: choice === undefined ? "menuitemcheckbox" : "menuitemradio", "aria-checked": checked };
  return (
    <button type="button" {...role} disabled={disabled} onClick={select} className={itemClass(danger)}>
      {content}
    </button>
  );
};

/** Wide enough to read, never wider than the panel around it (`popoverPanel`: its margins, padding and border). */
const LIST_WIDTH = "min-w-[min(13rem,calc(100vw-2rem-2px))]";

const SIDEWAYS: Record<string, -1 | 1> = { ArrowLeft: -1, ArrowRight: 1 };

const entriesOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
    (entry) => !(entry as HTMLButtonElement).disabled,
  );

/**
 * Menu entries in groups, with a line between groups; the arrow keys go from entry to entry.
 * `focusFirst` puts the focus on the first entry, for a menu opened with the keyboard. In a menu
 * bar, `onSideways` gets left (-1) and right (1), which switch to the neighbouring menu.
 */
export const MenuList = ({
  label,
  groups,
  onDone,
  focusFirst = false,
  onSideways,
}: {
  label: string;
  groups: MenuItem[][];
  onDone: () => void;
  focusFirst?: boolean;
  onSideways?: (step: -1 | 1) => void;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusFirst && ref.current) entriesOf(ref.current)[0]?.focus();
  }, [focusFirst]);
  const marks = groups.some((group) => group.some((item) => item.checked !== undefined || item.icon));
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className={`flex ${LIST_WIDTH} flex-col`}
      onKeyDown={(event) => {
        const step = SIDEWAYS[event.key];
        if (onSideways && step) {
          event.preventDefault();
          onSideways(step);
          return;
        }
        if (ref.current && moveFocus(event.key, entriesOf(ref.current), "vertical")) event.preventDefault();
      }}
    >
      {groups
        .filter((group) => group.length > 0)
        .map((group, index) => (
          <div
            key={group[0]?.label ?? index}
            {...(group[0]?.choice === undefined ? {} : { role: "group", "aria-label": group[0].choice })}
            className={`flex flex-col ${index > 0 ? "mt-1 border-t border-[var(--border)] pt-1" : ""}`}
          >
            {group.map((item) => (
              <Item key={item.label} item={item} marks={marks} onDone={onDone} />
            ))}
          </div>
        ))}
    </div>
  );
};

export type MenuButtonProps = Omit<ButtonProps, "onClick" | "children"> & {
  /** The accessible name of the button and of the menu. */
  label: string;
  /** What the button shows. */
  children: ReactNode;
  groups: MenuItem[][];
  /** Which edge the menu lines up with; "right" for buttons at the right end of a row. */
  align?: "left" | "right";
  /** Opens upwards, for buttons at the bottom of the window. */
  up?: boolean;
  /** A finger's size on a phone (`TOUCH_SIZE`), with the menu under the taller button. */
  touch?: boolean;
  /** Something to read above the entries, such as who is signed in; no entry, no focus. */
  header?: ReactNode;
};

/** Keys that open a menu button's menu at its first entry (WAI-ARIA APG, menu button). */
const OPENING_KEYS = new Set(["Enter", " ", "ArrowDown"]);

/**
 * Whether the open menu goes up: asked for, or measured after it opened, when it would end below
 * the window and fits above the button (the last row of a list on a phone). Sideways, `keepInWindow` places it.
 */
const useUpwards = (open: boolean, up: boolean) => {
  const panel = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  useLayoutEffect(() => {
    if (!open) {
      setFlipped(false);
      return;
    }
    const leave = keepInWindow(panel.current);
    const box = panel.current?.getBoundingClientRect();
    const button = panel.current?.parentElement?.getBoundingClientRect();
    if (box && button && box.bottom > window.innerHeight && button.top - box.height > 0) setFlipped(true);
    return leave;
  }, [open]);
  return { panel, upwards: up || flipped };
};

/**
 * A button that opens a menu under it. Opened with Enter, Space or down, the first entry has the
 * focus; after a choice or Escape the focus goes back to the button, so the keyboard goes on from
 * where it was (a dialog the choice opens hands it back there, too). Over an open document that is so
 * only with the keyboard; with the mouse the focus goes into the document, on a touch
 * screen it stays on the button (return-focus.tsx).
 */
export const MenuButton = ({
  label,
  children,
  groups,
  align = "left",
  up = false,
  touch = false,
  header,
  className = "",
  ...button
}: MenuButtonProps) => {
  const trigger = useRef<HTMLButtonElement>(null);
  const { open, toggle, close, ref } = usePopover(trigger);
  const [byKeys, setByKeys] = useState(false);
  const { panel, upwards } = useUpwards(open, up);
  const vertical = upwards
    ? `top-auto bottom-9 ${touch ? "max-sm:bottom-12" : ""}`
    : touch
      ? "max-sm:top-12"
      : "";
  const position = `${align === "right" ? "right-0 left-auto" : ""} ${vertical}`;
  const done = () => {
    close();
    trigger.current?.focus();
  };
  return (
    <div ref={ref} className="relative">
      <Button
        ref={trigger}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setByKeys(false);
          toggle();
        }}
        onKeyDown={(event) => {
          if (open || !OPENING_KEYS.has(event.key)) return;
          event.preventDefault();
          setByKeys(true);
          toggle();
        }}
        className={`${touch ? TOUCH_SIZE : ""} ${className}`}
        {...button}
      >
        {children}
      </Button>
      {open && (
        <div ref={panel} data-panel className={`${popoverPanel} ${position}`}>
          {header && <div className="mb-1 max-w-64 border-b border-[var(--border)] px-2 pb-2">{header}</div>}
          <MenuList label={label} groups={groups} onDone={done} focusFirst={byKeys} />
        </div>
      )}
    </div>
  );
};
