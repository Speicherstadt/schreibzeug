import { createContext, useContext, useState } from "react";
import type { ContextMenuProps } from "../ui/context-menu";
import { hasLostFocus } from "../ui/return-focus";

type At = ContextMenuProps["at"];
type Open = { id: string; at: At; back: HTMLElement | null };
type RowMenuContext = { open: Open | null; close: () => void };

/**
 * Das Menü einer Zeile am Zeiger (Rechtsklick, Umschalt+F10 oder Menütaste, node-row.tsx), mit den Einträgen
 * ihres Menüs „…“ (node-actions.tsx); in der ganzen Tabelle höchstens eins.
 */
export const RowMenu = createContext<RowMenuContext>({ open: null, close: () => {} });

/** Wo das Menü dieser Zeile offen ist, sonst null. */
export const useRowMenu = (id: string) => {
  const { open, close } = useContext(RowMenu);
  return open?.id === id ? { at: open.at, close } : null;
};

/** Der Stand für die Tabelle. Beim Schließen geht der Fokus zurück in die Zeile, außer er ist schon woanders. */
export const useRowMenuState = () => {
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => {
    if (hasLostFocus() || document.activeElement?.closest('[role="menu"]')) open?.back?.focus();
    setOpen(null);
  };
  return { open, close, show: setOpen };
};
