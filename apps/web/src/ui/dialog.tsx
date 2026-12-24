import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type DialogProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Room for a row of controls, e.g. the share dialog. */
  wide?: boolean;
  /** Room for a form with a table, e.g. the e-invoice; taller than the window, it scrolls. */
  large?: boolean;
  children: ReactNode;
};

/**
 * A modal on the native <dialog>: focus trap, Escape and the backdrop come from the browser, so the
 * dialog stays accessible without a library. It hangs on the body: moved with a row that the list
 * sorts anew, an open one would no longer be modal, and nothing would close it.
 */
const widths = {
  normal: "w-[min(26rem,calc(100%-2rem))]",
  wide: "w-[min(32rem,calc(100%-2rem))]",
  large: "w-[min(56rem,calc(100%-2rem))] max-h-[calc(100vh-2rem)] overflow-y-auto",
};

export const Dialog = ({ open, title, onClose, wide = false, large = false, children }: DialogProps) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click closes on the backdrop; the keyboard closes with Escape, which <dialog> handles
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={`m-auto ${widths[large ? "large" : wide ? "wide" : "normal"]} rounded-xl border border-[var(--border)] bg-[var(--background)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/40`}
    >
      {open && (
        <div className="flex flex-col gap-4 p-5">
          <h2 className="m-0 text-base font-semibold">{title}</h2>
          {children}
        </div>
      )}
    </dialog>,
    document.body,
  );
};

/** Ob gerade ein modaler Dialog die Seite dahinter sperrt. */
export const isBehindDialog = (): boolean => document.querySelector("dialog:modal") !== null;
