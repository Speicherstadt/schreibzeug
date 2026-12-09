import { useRef, useState } from "react";
import { everyOrNone, kept, ranged, type Selection, toggled } from "./selection";

/**
 * The selected rows of a table, in the order on the screen. Rows that left the list leave the
 * selection too; each change the user makes is said (`say`), so a screen reader hears how many.
 */
export const useSelection = (order: readonly string[], say: (count: number) => void) => {
  const [chosen, setChosen] = useState<Selection>(() => new Set());
  // The box clicked last: a click with Shift selects from there.
  const anchor = useRef<string | null>(null);
  const selected = kept(chosen, order);
  const change = (next: Selection) => {
    setChosen(next);
    say(next.size);
  };
  return {
    selected,
    /** A box clicked or toggled with Space; with Shift, the range from the box before. */
    check: (id: string, checked: boolean, shift: boolean) => {
      change(ranged(order, shift ? anchor.current : null, id, selected, checked));
      anchor.current = id;
    },
    toggle: (id: string) => {
      change(toggled(selected, id));
      anchor.current = id;
    },
    /** The box in the head: all, or none once all are. */
    everyOrNone: () => change(everyOrNone(order, selected)),
    all: () => change(new Set(order)),
    clear: () => change(new Set()),
  };
};
