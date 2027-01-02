import { type RefObject, useLayoutEffect } from "react";

/** So sieht eine Bestätigung aus, die über der Seite liegt. */
export const FLOATING_NOTE =
  "m-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm shadow [overflow-wrap:anywhere]";

const overlap = (one: Element, other: Element): boolean => {
  const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()];
  return a.top < b.bottom && b.top < a.bottom && a.left < b.right && b.left < a.right;
};

/**
 * Holt die Zeile mit dem Fokus unter der Meldung hervor, zuletzt den Knopf: Die Zeile kann höher sein als der Platz.
 * Liegt nichts darunter, bewegt sich nichts, auch nicht, wenn jemand inzwischen weitergescrollt hat.
 */
const uncoverFocus = (around: HTMLElement, message: HTMLElement) => {
  const focused = document.activeElement;
  const row = focused?.closest("li, tr");
  // Ein offenes Menü liegt über der Meldung und soll nicht unter dem Zeiger wegrücken.
  if (!row || !around.contains(row) || row.querySelector('[aria-expanded="true"]')) return;
  if (!overlap(message, row)) return;
  // In Klammern: Neuere Browser geben ein Promise zurück.
  for (const element of [row, focused]) void element?.scrollIntoView?.({ block: "nearest" });
};

/** Wie weit `around` unter dem Anfang der Seite liegt, höchstens die halbe Höhe des Bereichs, der scrollt. */
const distanceAbove = (around: HTMLElement): number => {
  const page = around.closest("main");
  const start = page?.firstElementChild;
  if (!page || !start) return 0;
  const padding = Number.parseFloat(getComputedStyle(start).paddingTop) || 0;
  const above = around.getBoundingClientRect().top - start.getBoundingClientRect().top - padding;
  return Math.max(0, Math.min(above, page.clientHeight / 2));
};

/** Setzt `data-below`, solange etwas außerhalb von `around` den Fokus hat, das sonst unter der Meldung läge. */
const makeWay = (around: HTMLElement, message: HTMLElement) => {
  delete around.dataset.below;
  const focused = document.activeElement;
  if (!focused?.matches("a, button, input") || around.contains(focused)) return;
  if (overlap(message, focused)) around.dataset.below = "";
};

/**
 * Für eine Meldung, die beim Scrollen oben haftet und keinen Platz nimmt. Solange sie zu sehen ist (`shown`: was sie
 * sagt, sonst null), ist `--done` in `around` der Abstand, den mit `scroll-mt` hält, was dort den Fokus bekommt.
 * Mit `--above` kann sie ganz oben auf der Seite liegen und mit der Tabulatortaste doch bei ihrer Liste kommen; es ist
 * höchstens die halbe Höhe, sonst schöbe das Ende einer kurzen Liste sie hinaus.
 */
export const useFloatingMessage = (
  around: RefObject<HTMLElement | null>,
  message: RefObject<HTMLElement | null>,
  shown: string | null,
) =>
  useLayoutEffect(() => {
    const [area, box] = [around.current, message.current];
    if (shown === null || !area || !box) return;
    area.style.setProperty("--done", `calc(${box.offsetHeight}px + 0.75rem)`);
    area.style.setProperty("--above", `${distanceAbove(area)}px`);
    const onFocus = () => makeWay(area, box);
    onFocus();
    uncoverFocus(area, box);
    // Ging damit das Menü zu, das die Zeile eben noch hielt. Andere Tasten nicht: Wer scrollt, käme nicht weg.
    // Erst im nächsten Bild: Die Leertaste klickt nach dem `keyup`, das Menü ist hier noch offen.
    const onKey = ({ key }: KeyboardEvent) => {
      if (["Escape", "Enter", " "].includes(key)) requestAnimationFrame(() => uncoverFocus(area, box));
    };
    document.addEventListener("focusin", onFocus);
    area.addEventListener("keyup", onKey);
    return () => {
      document.removeEventListener("focusin", onFocus);
      area.removeEventListener("keyup", onKey);
      delete area.dataset.below;
      area.style.removeProperty("--done");
      area.style.removeProperty("--above");
    };
  }, [around, message, shown]);
