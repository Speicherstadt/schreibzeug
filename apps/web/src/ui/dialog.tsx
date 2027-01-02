import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useReturnFocus } from "./return-focus";

export type DialogProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Room for a row of controls, e.g. the share dialog. */
  wide?: boolean;
  /** Room for a form with a table, e.g. the e-invoice; taller than the window, it scrolls. */
  large?: boolean;
  /**
   * Solange etwas unterwegs ist, das sich nicht zurückholen lässt: Escape und ein Klick daneben schließen
   * den Dialog dann nicht. Den Knopf zum Abbrechen sperrt, wer ihn zeigt.
   */
  locked?: boolean;
  /**
   * Id des kurzen Textes, den ein Screenreader beim Öffnen nach dem Titel vorlesen kann. Wann ein Dialog
   * einen bekommt, steht in DESIGN.md, „Bausteine“.
   */
  describedBy?: string | undefined;
  children: ReactNode;
};

const widths = {
  normal: "w-[min(26rem,calc(100%-2rem))]",
  wide: "w-[min(32rem,calc(100%-2rem))]",
  large: "w-[min(56rem,calc(100%-2rem))] max-h-[calc(100vh-2rem)] overflow-y-auto",
};

/**
 * Vor dem Schließen: Der Browser gibt den Fokus danach an das Feld zurück, das ihn vorher hatte. Nach einem
 * Mausklick im Dialog ließe Chromium die Schreibmarke aber dort: Das Feld hätte den Ring und nähme keine Taste an.
 * Ohne Auswahl kommt sie mit. `blur()` und `focus()` danach täten es auch, aber ein Feld zu verlassen hat Folgen:
 * Der Dateiname benennt dann um (editor/file-title.tsx).
 */
const releaseCaret = (behind: Element | null) => {
  if (behind instanceof HTMLInputElement || behind instanceof HTMLTextAreaElement)
    document.getSelection()?.removeAllRanges();
};

/**
 * A modal on the native <dialog>: focus trap, Escape and the backdrop come from the browser, so the
 * dialog stays accessible without a library. Closed over a document, the focus goes back into it.
 * It hangs on the body: moved with a row that the list sorts anew, an open one would no longer be
 * modal, and nothing would close it.
 */
export const Dialog = ({
  open,
  title,
  onClose,
  wide = false,
  large = false,
  locked = false,
  describedBy,
  children,
}: DialogProps) => {
  const ref = useRef<HTMLDialogElement>(null);
  const behind = useRef<Element | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      behind.current = document.activeElement;
      dialog.showModal();
    }
    if (!open && dialog.open) {
      releaseCaret(behind.current);
      dialog.close();
    }
  }, [open]);
  useReturnFocus(open);

  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click closes on the backdrop; the keyboard closes with Escape, which <dialog> handles
    <dialog
      ref={ref}
      aria-label={title}
      aria-describedby={describedBy}
      // `closedby`, denn ein zweites Escape hält `cancel` in Chrome nicht mehr auf (HTML, „close watcher“);
      // `cancel` für Browser, die `closedby` noch nicht kennen.
      closedby={locked ? "none" : undefined}
      onCancel={(event) => {
        if (locked) event.preventDefault();
        else releaseCaret(behind.current);
      }}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current && !locked) onClose();
      }}
      className={`m-auto ${widths[large ? "large" : wide ? "wide" : "normal"]} rounded-xl border border-[var(--border)] bg-[var(--background)] p-0 text-[var(--foreground)] shadow-xl backdrop:bg-black/40`}
    >
      {open && (
        // Lange Dateinamen ohne Leerstelle brechen um, in Titel und Text.
        <div className="flex flex-col gap-4 p-5 break-words">
          <h2 className="m-0 text-base font-semibold">{title}</h2>
          {children}
        </div>
      )}
    </dialog>,
    document.body,
  );
};
