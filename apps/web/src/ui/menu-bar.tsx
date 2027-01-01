import { useEffect, useRef, useState } from "react";
import { type MenuItem, MenuList } from "./menu";
import { moveFocus } from "./menu-keys";
import { useReturnFocus } from "./return-focus";
import { keepInWindow, popoverPanel } from "./use-popover";

export type Menu = { label: string; groups: MenuItem[][] };

/** A menu's panel under its button. */
const MenuPanel = ({
  menu,
  onDone,
  focusFirst,
  onSideways,
}: {
  menu: Menu;
  onDone: () => void;
  focusFirst: boolean;
  onSideways: (step: -1 | 1) => void;
}) => (
  <div ref={keepInWindow} className={`${popoverPanel} top-8 z-20`}>
    <MenuList
      label={menu.label}
      groups={menu.groups}
      onDone={onDone}
      focusFirst={focusFirst}
      onSideways={onSideways}
    />
  </div>
);

const barButtons = (bar: HTMLElement) => [...bar.querySelectorAll<HTMLElement>(":scope > div > button")];

/**
 * A row of menus as in a desktop office suite: a click opens one, moving to a neighbour while one is
 * open switches to it, and a click elsewhere, Escape or a click into the document (the window loses
 * focus to the engine's frame) closes it. With the keyboard as the ARIA menu bar pattern has it:
 * left and right go along the bar (and switch an open menu), Enter, Space or down open a menu at
 * its first entry, and Escape goes back to the bar; a choice, and Escape in a menu opened with the
 * mouse, go into the document (return-focus.tsx).
 */
export const MenuBar = ({ label, menus }: { label: string; menus: Menu[] }) => {
  const [open, setOpen] = useState<string | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const leaveToDocument = useReturnFocus(open !== null, true);
  const openMenu = (name: string | null, keyboard: boolean) => {
    setByKeyboard(keyboard);
    setOpen(name);
  };

  useEffect(() => {
    if (open === null) return;
    const close = () => setOpen(null);
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const index = menus.findIndex((menu) => menu.label === open);
      close();
      if (byKeyboard && ref.current?.contains(document.activeElement))
        barButtons(ref.current)[index]?.focus();
    };
    // F6 führt in einer Notiz auf derselben Seite weiter; in den anderen Editoren sagt es `blur`. Ohne Ziel
    // verlässt der Fokus die Seite, oder der Eintrag ist weg.
    const bar = ref.current;
    const onFocusOut = ({ relatedTarget }: FocusEvent) => {
      if (relatedTarget && !bar?.contains(relatedTarget as Node)) close();
    };
    bar?.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      bar?.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [open, menus, byKeyboard]);

  return (
    <div ref={ref} role="menubar" aria-label={label} className="flex flex-wrap items-center">
      {menus.map((menu, index) => (
        <div key={menu.label} role="none" className="relative">
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === menu.label}
            // A click from the keyboard (Enter, Space) has no pointer behind it: detail 0.
            onClick={(event) => openMenu(open === menu.label ? null : menu.label, event.detail === 0)}
            onPointerEnter={() => open !== null && openMenu(menu.label, false)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                openMenu(menu.label, true);
                return;
              }
              const buttons = ref.current ? barButtons(ref.current) : [];
              if (!moveFocus(event.key, buttons, "horizontal")) return;
              event.preventDefault();
              const next = menus[buttons.indexOf(document.activeElement as HTMLElement)];
              if (open !== null && next) openMenu(next.label, true);
            }}
            className="h-7 rounded-md px-2 text-sm hover:bg-[var(--muted)] aria-expanded:bg-[var(--muted)]"
          >
            {menu.label}
          </button>
          {open === menu.label && (
            <MenuPanel
              menu={menu}
              onDone={() => {
                // Not back to the title: the space bar would open the menu again and pick an entry.
                const isLeaving = leaveToDocument();
                setOpen(null);
                // Unless the document cannot take it: none is open, or its on-screen keyboard would open.
                if (!isLeaving && byKeyboard && ref.current?.contains(document.activeElement))
                  barButtons(ref.current)[index]?.focus();
              }}
              focusFirst={byKeyboard}
              onSideways={(step) => {
                const next = menus[(index + step + menus.length) % menus.length];
                if (next) openMenu(next.label, true);
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
};
