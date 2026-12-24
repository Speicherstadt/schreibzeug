import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useReturnFocus } from "./return-focus";

/**
 * Open state for a small menu next to its button. It closes on a click elsewhere and on Escape. A
 * click into the document lands in the engine's iframe and never reaches this document; the window
 * losing focus stands for it. With `returnTo`, Escape puts the focus back there (the button that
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
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [open, close, returnTo]);

  return { open, toggle, close, ref };
};

/** Space kept between an open menu and the window's edge. */
const EDGE = 8;

/** How far a panel moves left so it ends inside the window (a menu far right on a phone). */
export const shiftIntoView = (left: number, width: number, windowWidth: number): number =>
  Math.min(0, Math.max(EDGE - left, windowWidth - EDGE - (left + width)));

/**
 * As the `ref` of a panel with `popoverPanel`: moves it left where it would run past the window's edge, and
 * again when the window changes (a phone turned with the menu open).
 */
export const keepInWindow = (panel: HTMLElement | null) => {
  if (!panel) return;
  const place = () => {
    panel.style.marginLeft = "";
    const { left, width } = panel.getBoundingClientRect();
    // The page's own width: on a phone the window grows with a menu that sticks out.
    const shift = shiftIntoView(left, width, document.documentElement.clientWidth);
    // A margin, no `transform`: with that, a phone keeps the page as wide as the menu reached before.
    if (shift < 0) panel.style.marginLeft = `${shift}px`;
  };
  place();
  window.addEventListener("resize", place);
  return () => window.removeEventListener("resize", place);
};

/** The look of the panel under a toolbar button, never wider than the window; with `keepInWindow` as its `ref`. */
export const popoverPanel =
  "absolute top-9 left-0 z-10 m-0 flex w-max max-w-[calc(100vw-1rem)] flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg";
