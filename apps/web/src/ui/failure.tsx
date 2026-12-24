import { type ReactNode, useEffect, useRef } from "react";

/**
 * Warum etwas nicht ging, unter dem Knopf, der es auslöste. Kommt ins Bild, wo es sonst unter dem Fensterrand läge;
 * steht es schon da, bewegt sich nichts.
 */
export const Failure = ({ children, className = "" }: { children: ReactNode; className?: string }) => {
  const line = useRef<HTMLParagraphElement>(null);
  // In Klammern: Neuere Browser geben ein Promise zurück, und React nähme es für die Funktion zum Aufräumen.
  useEffect(() => {
    void line.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <p ref={line} role="alert" className={`m-0 text-sm text-[var(--danger)] ${className}`}>
      {children}
    </p>
  );
};
