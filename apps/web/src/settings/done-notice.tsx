import { type RefObject, useEffect } from "react";

/** Was geklappt hat. `heard`: nur für den Screenreader, weil es auf der Seite schon anders zu sehen ist. */
export type Done = { text: string; heard?: boolean };

/**
 * Die Zeile dafür steht immer da, damit ein Screenreader sie ansagt. Sie haftet beim Scrollen oben und nimmt keinen
 * Platz, damit keine Zeile rutscht (wie die Leiste der Auswahl in files/node-table.tsx). Läge die Zeile mit dem Fokus
 * darunter, rückt die Seite ein Stück.
 */
export const DoneNotice = ({ done, rows }: { done: Done | null; rows: RefObject<HTMLElement | null> }) => {
  const isShown = done !== null && !done.heard;
  useEffect(() => {
    const row = isShown ? document.activeElement?.closest("li") : null;
    // In Klammern: Neuere Browser geben ein Promise zurück, und React nähme es für die Funktion zum Aufräumen.
    if (row && rows.current?.contains(row)) void row.scrollIntoView?.({ block: "nearest" });
  }, [isShown, rows]);
  return (
    <div className="sticky top-2 z-1 -mb-3 h-0">
      <p
        role="status"
        className={
          isShown
            ? "absolute inset-x-0 top-0 m-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm shadow [overflow-wrap:anywhere]"
            : "sr-only"
        }
      >
        {done?.text}
      </p>
    </div>
  );
};
