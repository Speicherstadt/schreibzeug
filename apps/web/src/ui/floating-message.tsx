import { Check } from "lucide-react";
import { type ReactNode, type RefObject, useLayoutEffect } from "react";

/**
 * Eine Bestätigung, die über der Seite liegt: die Klasse ihrer Zeile und ihr Inhalt. Klicks gehen hindurch, sie lässt
 * sich ja nicht schließen: So erreicht man das Suchfeld darunter, und sie macht ihm Platz.
 */
export const FLOATING_NOTE =
  "m-0 pointer-events-none flex items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm shadow [overflow-wrap:anywhere]";
export const FloatingNote = ({ children }: { children: ReactNode }) => (
  <>
    <Check size={16} className="mt-0.5 shrink-0" aria-hidden />
    <span className="min-w-0">{children}</span>
  </>
);

/** Ab dieser Höhe des Fensters haften die Meldungen der Dateilisten (files/table-messages.tsx). */
const STICKS = "(min-height: 20rem)";

const overlap = (one: Element, other: Element): boolean => {
  const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()];
  return a.top < b.bottom && b.top < a.bottom && a.left < b.right && b.left < a.right;
};

/** Holt die Zeile mit dem Fokus unter der Meldung hervor, zuletzt den Knopf: Die Zeile kann höher sein als der Platz. */
const uncoverFocus = (around: HTMLElement, message: HTMLElement) => {
  const focused = document.activeElement;
  const row = focused?.closest("li, tr");
  // Ein offenes Menü liegt über der Meldung und soll nicht unter dem Zeiger wegrücken.
  if (!row || !around.contains(row) || row.querySelector('[aria-expanded="true"]')) return;
  // Wer inzwischen weitergescrollt hat, bleibt dort.
  if (!overlap(message, row)) return;
  // In Klammern: Neuere Browser geben ein Promise zurück.
  for (const element of [row, focused]) void element?.scrollIntoView?.({ block: "nearest" });
};

/** Wie weit `around` unter dem Anfang der Seite liegt. Haftet die Meldung, höchstens so, dass sie im Bild bleibt. */
const distanceAbove = (around: HTMLElement): number => {
  const page = around.closest("main");
  const start = page?.firstElementChild;
  if (!page || !start) return 0;
  const padding = Number.parseFloat(getComputedStyle(start).paddingTop) || 0;
  const above = around.getBoundingClientRect().top - start.getBoundingClientRect().top - padding;
  // Am Ende einer Liste liegt deren Rand so hoch; weiter unten schöbe er die Meldung hinaus.
  const end = window.matchMedia(STICKS).matches ? page.clientHeight - 2 * padding : above;
  return Math.max(0, Math.min(above, end));
};

/** Oben auf der Seite, oder bei `around`, wenn dort oben sonst etwas mit dem Fokus darunter läge. */
const place = (around: HTMLElement, message: HTMLElement) => {
  const focused = document.activeElement;
  // Beim Klick auf „Schließen“ bekommt es den Fokus: Rückte die Meldung dann, ginge der Klick daneben.
  if (message.contains(focused)) return;
  around.style.setProperty("--above", `${distanceAbove(around)}px`);
  if (!focused?.matches("a, button, input") || around.contains(focused)) return;
  if (overlap(message, focused)) around.style.setProperty("--above", "0px");
};

/**
 * Für eine Meldung, die beim Scrollen oben haftet und keinen Platz nimmt. Solange sie zu sehen ist (`shown`: was sie
 * sagt, sonst null), ist `--done` in `around` der Abstand, den mit `scroll-mt` hält, was dort den Fokus bekommt. Mit
 * `--above` kann sie ganz oben auf der Seite liegen und mit der Tabulatortaste doch bei ihrer Liste kommen.
 *
 * Liegt die Zeile mit dem Fokus darunter, kommt sie hervor; mit `keyboardOnly` nicht nach einem Mausklick: Ein zweiter
 * träfe sonst eine andere Zeile.
 */
export const useFloatingMessage = (
  around: RefObject<HTMLElement | null>,
  message: RefObject<HTMLElement | null>,
  shown: string | null,
  { keyboardOnly = false } = {},
) =>
  useLayoutEffect(() => {
    const [area, box] = [around.current, message.current];
    if (shown === null || !area || !box) return;
    const onPlace = () => {
      area.style.setProperty("--done", `calc(${box.offsetHeight}px + 0.75rem)`);
      place(area, box);
    };
    const uncover = () => {
      if (!keyboardOnly || document.activeElement?.matches(":focus-visible")) uncoverFocus(area, box);
    };
    onPlace();
    uncover();
    // Ging damit das Menü zu, das die Zeile eben noch hielt. Andere Tasten nicht: Wer scrollt, käme nicht weg.
    const onKey = ({ key }: KeyboardEvent) => {
      // Die Leertaste klickt erst nach diesem Ereignis.
      if (["Escape", "Enter", " "].includes(key)) setTimeout(uncover);
    };
    document.addEventListener("focusin", onPlace);
    area.addEventListener("keyup", onKey);
    // Das Fenster wird schmaler, oder über der Liste kommt ein Hinweis dazu.
    const resized = new ResizeObserver(onPlace);
    for (const element of [area.closest("main")?.firstElementChild, box])
      if (element) resized.observe(element);
    return () => {
      resized.disconnect();
      document.removeEventListener("focusin", onPlace);
      area.removeEventListener("keyup", onKey);
      area.style.removeProperty("--done");
      area.style.removeProperty("--above");
    };
  }, [around, message, shown, keyboardOnly]);
