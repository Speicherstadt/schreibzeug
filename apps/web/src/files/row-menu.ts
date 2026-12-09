import { createContext, useContext } from "react";

/** Where the menu of a row opens at the pointer, and how it closes again. */
export type RowMenuAt = { id: string; x: number; y: number };

export type RowMenuContext = { at: RowMenuAt | null; close: () => void };

/**
 * The menu of one row opened with a right click, Shift+F10 or the menu key (node-table.tsx), with
 * the entries of its menu "…" (node-actions.tsx); one at a time for the whole table.
 */
export const RowMenu = createContext<RowMenuContext>({ at: null, close: () => {} });

/** Where the menu of this row is open, or null. */
export const useRowMenu = (id: string) => {
  const { at, close } = useContext(RowMenu);
  return at?.id === id ? { x: at.x, y: at.y, close } : null;
};
