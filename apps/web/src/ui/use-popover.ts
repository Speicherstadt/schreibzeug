import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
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

/** Space kept between an open menu and the window's edge. */
const EDGE = 8;

/** How far a panel moves so it lies inside the window: left (below 0) for a menu far right on a phone, or right. */
export const shiftIntoView = (left: number, width: number, windowWidth: number): number =>
  Math.max(EDGE - left, Math.min(0, windowWidth - EDGE - (left + width)));

/**
 * As the `ref` of a panel with `popoverPanel` (`MenuButton` calls it in an effect of its own): moves it sideways
 * where it would run past the window's edge, and again when the window changes (a phone turned with the menu open).
 */
export const keepInWindow = (panel: HTMLElement | null) => {
  if (!panel) return;
  const place = () => {
    panel.style.marginInline = "";
    const { left, width } = panel.getBoundingClientRect();
    // The page's own width: on a phone the window grows with a menu that sticks out.
    const shift = shiftIntoView(left, width, document.documentElement.clientWidth);
    // A margin, no `transform`: with that, a phone keeps the page as wide as the menu reached before.
    // Both sides: the left one moves a panel at `left-0`, the right one a panel at `right-0`.
    if (shift !== 0) panel.style.marginInline = `${shift}px ${-shift}px`;
  };
  place();
  window.addEventListener("resize", place);
  return () => window.removeEventListener("resize", place);
};

/** The look of the panel under a toolbar button, never wider than the window; with `keepInWindow` as its `ref`. */
export const popoverPanel =
  "absolute top-9 left-0 z-10 m-0 flex w-max max-w-[calc(100vw-1rem)] flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg";
