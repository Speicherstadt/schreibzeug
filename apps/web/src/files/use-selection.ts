import { useRef, useState } from "react";
import { everyOrNone, ranged, type Selection } from "./selection";

/**
 * Die ausgewählten Zeilen einer Tabelle, in der Reihenfolge auf dem Schirm. Was die Liste verlässt, zählt nicht mehr
 * mit; jede Änderung von Hand geht an `say`, damit ein Screenreader die Zahl hört.
 */
export const useSelection = (order: readonly string[], say: (count: number) => void) => {
  const [chosen, setChosen] = useState<Selection>(new Set());
  // Das zuletzt benutzte Kästchen: Ein Umschalt-Klick wählt von dort.
  const anchor = useRef<string | null>(null);
  const selected: Selection = new Set(order.filter((id) => chosen.has(id)));
  // Sonst wäre eine Zeile, die zurückkommt (aus dem Papierkorb geholt), wieder gewählt, ohne dass es jemand tat.
  if (selected.size < chosen.size) setChosen(selected);
  const change = (next: Selection) => {
    setChosen(next);
    say(next.size);
  };
  return {
    selected,
    check: (id: string, checked: boolean, shift: boolean) => {
      change(ranged(order, shift ? anchor.current : null, id, selected, checked));
      anchor.current = id;
    },
    everyOrNone: () => change(everyOrNone(order, selected)),
    all: () => change(new Set(order)),
    clear: () => change(new Set()),
  };
};
