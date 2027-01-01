import { type ReactNode, type RefObject, useEffect, useRef } from "react";

/**
 * Warum etwas nicht ging, unter dem Knopf, der es auslöste. Kommt ins Bild, wo es sonst unter dem Fensterrand läge;
 * steht es schon da, bewegt sich nichts. Mit `within` nur, solange der Fokus in diesem Bereich oder nirgends ist: Wer
 * inzwischen anderswo tippt, behält sein Feld im Bild.
 */
export const Failure = ({
  children,
  className = "",
  id,
  within,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  within?: RefObject<HTMLElement | null>;
}) => {
  const line = useRef<HTMLParagraphElement>(null);
  // In Klammern: Neuere Browser geben ein Promise zurück, und React nähme es für die Funktion zum Aufräumen.
  useEffect(() => {
    const focused = document.activeElement;
    if (within && focused !== document.body && !within.current?.contains(focused)) return;
    void line.current?.scrollIntoView?.({ block: "nearest" });
  }, [within]);
  return (
    <p ref={line} id={id} role="alert" className={`m-0 text-sm text-[var(--danger)] ${className}`}>
      {children}
    </p>
  );
};
