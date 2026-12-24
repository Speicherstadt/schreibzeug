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

/** The look of the panel under a toolbar button. */
export const popoverPanel =
  "absolute top-9 left-0 z-10 m-0 flex w-max flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 shadow-lg";
