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

/** How far a panel moves so it lies between the edges: left (below 0) for a menu far right on a phone, or right. */
export const shiftIntoView = (left: number, width: number, view: { left: number; right: number }): number =>
  Math.max(view.left + EDGE - left, Math.min(0, view.right - EDGE - (left + width)));

type View = { left: number; top: number; right: number; bottom: number };

/** The part of the page a panel can be seen in: the window, less what a scrolling parent (`<main>`) cuts off. */
const viewOf = (panel: HTMLElement): View => {
  const parentsOf = (element: HTMLElement): HTMLElement[] =>
    element.parentElement ? [element.parentElement, ...parentsOf(element.parentElement)] : [];
  // The page's own size: on a phone the window grows with a menu that sticks out.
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

/** The panel's end does not scroll the page, an entry with the focus keeps its ring in view, a scroll bar its own room. */
const SCROLLS = {
  overflowY: "auto",
  overscrollBehavior: "contain",
  scrollPaddingBlock: "0.5rem",
  scrollbarGutter: "stable",
};
const FREE = {
  maxHeight: "",
  overflowY: "",
  overscrollBehavior: "",
  scrollPaddingBlock: "",
  scrollbarGutter: "",
};

/**
 * Lets a panel higher than `room` scroll by itself. It then ends in the middle of an entry: Without a scroll bar in
 * sight, as on a phone, only that shows that more follow.
 */
export const limitHeight = (panel: HTMLElement, room: number) => {
  Object.assign(panel.style, FREE);
  const { top, height } = panel.getBoundingClientRect();
  if (height <= room) return;
  const middles = [...panel.querySelectorAll("button")].map((entry) => {
    const box = entry.getBoundingClientRect();
    return box.top + box.height / 2 - top;
  });
  const end = Math.max(0, ...middles.filter((middle) => middle <= room)) || Math.max(0, room);
  Object.assign(panel.style, SCROLLS, { maxHeight: `${end}px` });
};

/**
 * As the `ref` of a panel with `popoverPanel`: keeps it where it can be seen, and again when the window changes (a
 * phone turned with the menu open). A panel that does not fit under its button goes above it if there is more room,
 * and what still does not fit scrolls. Sideways it moves.
 */
export const keepInWindow = (panel: HTMLElement | null) => {
  const anchor = panel?.parentElement;
  if (!panel || !anchor) return;
  const place = () => {
    Object.assign(panel.style, FREE, { marginInline: "", top: "", bottom: "" });
    const view = viewOf(panel);
    const box = panel.getBoundingClientRect();
    const button = anchor.getBoundingClientRect();
    const isAbove = box.bottom <= button.top;
    const gap = isAbove ? button.top - box.bottom : box.top - button.bottom;
    const above = button.top - gap - view.top - EDGE;
    const below = view.bottom - EDGE - button.bottom - gap;
    const goesUp = !isAbove && box.height > below && above > below;
    if (goesUp) Object.assign(panel.style, { top: "auto", bottom: `${button.height + gap}px` });
    limitHeight(panel, isAbove || goesUp ? above : below);
    const { left, width } = panel.getBoundingClientRect();
    const shift = shiftIntoView(left, width, view);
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
