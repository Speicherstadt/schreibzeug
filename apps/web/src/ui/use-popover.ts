import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { EDGE, FREE, limitHeight, measure } from "./fit-height";
import { useReturnFocus } from "./return-focus";

/**
 * Open state for a small menu next to its button. It closes on a click elsewhere and on Escape. A
 * click into the document lands in the engine's iframe and never reaches this document; the window
 * losing focus stands for it. It also closes when the focus goes elsewhere on the page (F6). With `returnTo`, Escape puts the focus back there (the button that
 * opened it), as it would otherwise fall to the page when the menu goes. Over an open document
 * return-focus.tsx decides: opened with the mouse, the focus goes into the document.
 */
export const usePopover = (returnTo?: RefObject<HTMLElement | null>) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useReturnFocus(open);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((current) => !current), []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (ref.current?.contains(document.activeElement)) returnTo?.current?.focus();
      close();
    };
    // Ohne Ziel verlässt der Fokus die Seite, oder der Eintrag ist weg.
    const panel = ref.current;
    const onFocusOut = ({ relatedTarget }: FocusEvent) => {
      if (relatedTarget && !panel?.contains(relatedTarget as Node)) close();
    };
    panel?.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      panel?.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [open, close, returnTo]);

  return { open, toggle, close, ref };
};

/** How far a panel moves so it lies between the edges: left (below 0) for a menu far right on a phone, or right. */
export const shiftIntoView = (left: number, width: number, view: { left: number; right: number }): number =>
  Math.max(view.left + EDGE - left, Math.min(0, view.right - EDGE - (left + width)));

type View = { left: number; top: number; right: number; bottom: number };

/** Der Teil der Seite, in dem man das Menü sieht: das Fenster ohne das, was ein scrollendes `<main>` abschneidet. */
const viewOf = (panel: HTMLElement): View => {
  const parentsOf = (element: HTMLElement): HTMLElement[] =>
    element.parentElement ? [element.parentElement, ...parentsOf(element.parentElement)] : [];
  // Die Breite der Seite selbst: Am Handy wächst das Fenster mit einem Menü, das übersteht.
  const { clientWidth, clientHeight } = document.documentElement;
  return parentsOf(panel)
    .filter(
      (parent) => parent !== document.documentElement && getComputedStyle(parent).overflowY !== "visible",
    )
    .map((parent) => {
      const { left, top } = parent.getBoundingClientRect();
      const [x, y] = [left + parent.clientLeft, top + parent.clientTop];
      return { left: x, top: y, right: x + parent.clientWidth, bottom: y + parent.clientHeight };
    })
    .reduce(
      (view, box) => ({
        left: Math.max(view.left, box.left),
        top: Math.max(view.top, box.top),
        right: Math.min(view.right, box.right),
        bottom: Math.min(view.bottom, box.bottom),
      }),
      { left: 0, top: 0, right: clientWidth, bottom: clientHeight },
    );
};

/** Legt das Panel an seine Stelle: Seite, Höhe und seitliche Lage. Mehrmals aufgerufen, ändert sich nichts. */
const place = (panel: HTMLElement, anchor: HTMLElement) => {
  const { scrollTop } = panel;
  // Gemessen wird außerhalb der Seite: Ein langes Menü gäbe ihr sonst eine Scrollleiste, und alles bräche anders um.
  Object.assign(panel.style, FREE, { marginInline: "", top: "", bottom: "", position: "fixed" });
  const content = measure(panel);
  Object.assign(panel.style, { position: "", maxHeight: "0", overflowY: "hidden" });
  const view = viewOf(panel);
  const box = panel.getBoundingClientRect();
  const button = anchor.getBoundingClientRect();
  const isAbove = box.bottom <= button.top;
  const gap = isAbove ? button.top - box.bottom : box.top - button.bottom;
  const above = button.top - gap - view.top;
  const below = view.bottom - button.bottom - gap;
  const goesUp = !isAbove && content.height > below && above > below;
  const isPlaced = limitHeight(panel, content, isAbove || goesUp ? above : below);
  if (goesUp && isPlaced) Object.assign(panel.style, { top: "auto", bottom: `${button.height + gap}px` });
  panel.scrollTop = scrollTop;
  const { left, width } = panel.getBoundingClientRect();
  const shift = shiftIntoView(left, width, view);
  // A margin, no `transform`: with that, a phone keeps the page as wide as the menu reached before.
  // Both sides: the left one moves a panel at `left-0`, the right one a panel at `right-0`.
  if (shift !== 0) panel.style.marginInline = `${shift}px ${-shift}px`;
  // Im kleiner gewordenen Fenster bleibt der Eintrag zu sehen, auf dem die Tastatur steht.
  if (panel.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: "nearest" });
};

/**
 * Als `ref` eines Panels mit `popoverPanel`: hält es dort, wo man es sieht, auch wenn sich das Fenster ändert (ein
 * gedrehtes Handy) oder der Inhalt noch wächst (Bilder der Folienlayouts). Was unter dem Knopf nicht passt, klappt nach
 * oben, wenn dort mehr Platz ist, und was auch dann nicht passt, scrollt (fit-height.ts).
 */
export const keepInWindow = (panel: HTMLElement | null) => {
  const anchor = panel?.parentElement;
  if (!panel || !anchor) return;
  const update = () => place(panel, anchor);
  // Mit der Tastatur gedrückt, kann der Knopf aus dem Bild gescrollt sein, mit der Maus halb am Rand liegen; ein
  // gedrehtes Handy schiebt ihn hinaus.
  const open = () => {
    anchor.scrollIntoView({ block: "nearest", inline: "nearest" });
    update();
  };
  open();
  const sizes = new ResizeObserver(update);
  for (const child of panel.children) sizes.observe(child);
  window.addEventListener("resize", open);
  return () => {
    sizes.disconnect();
    window.removeEventListener("resize", open);
  };
};

/** The look of the panel under a toolbar button, never wider than the window; with `keepInWindow` as its `ref`. */
export const popoverPanel =
  "absolute top-9 left-0 z-10 m-0 flex w-max max-w-[calc(100vw-1rem)] flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg";
