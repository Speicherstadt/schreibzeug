import { type RefObject, useLayoutEffect } from "react";

/** So sieht eine Bestätigung aus, die über der Seite liegt. */
export const FLOATING_NOTE =
  "m-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm shadow [overflow-wrap:anywhere]";

/**
 * Holt die Zeile mit dem Fokus unter der Meldung hervor, zuletzt den Knopf: Die Zeile kann höher sein als der Platz.
 * Liegt nichts darunter, bewegt sich nichts.
 */
const uncoverFocus = (around: HTMLElement, message: HTMLElement) => {
  const focused = document.activeElement;
  const row = focused?.closest("li, tr");
  // Ein offenes Menü liegt über der Meldung und soll nicht unter dem Zeiger wegrücken.
  if (!row || !around.contains(row) || row.querySelector('[aria-expanded="true"]')) return;
  const [over, under] = [message.getBoundingClientRect(), row.getBoundingClientRect()];
  if (under.top >= over.bottom || under.bottom <= over.top) return;
  // In Klammern: Neuere Browser geben ein Promise zurück.
  for (const element of [row, focused]) void element?.scrollIntoView?.({ block: "nearest" });
};

/**
 * Für eine Meldung, die beim Scrollen oben haftet und keinen Platz nimmt. Solange sie zu sehen ist (`shown`: was sie
 * sagt, sonst null), steht in `around` ihre Höhe als `--message`, und `--done` ist der Abstand, den mit `scroll-mt`
 * hält, was dort den Fokus bekommt.
 */
export const useFloatingMessage = (
  around: RefObject<HTMLElement | null>,
  message: RefObject<HTMLElement | null>,
  shown: string | null,
) =>
  useLayoutEffect(() => {
    const [area, box] = [around.current, message.current];
    if (shown === null || !area || !box) return;
    area.style.setProperty("--message", `${box.offsetHeight}px`);
    area.style.setProperty("--done", `calc(${box.offsetHeight}px + 0.75rem)`);
    uncoverFocus(area, box);
    return () => {
      area.style.removeProperty("--message");
      area.style.removeProperty("--done");
    };
  }, [around, message, shown]);
