import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { Notice } from "../files/table-notice";
import { useOnceUncovered } from "../ui/return-focus";
import { useNotice } from "../ui/use-notice";

/** Was geklappt hat, bis es nach ein paar Sekunden geht; hinter einem Dialog erst, wenn er zu ist. */
export const useDone = () => {
  const [done, say] = useNotice<Notice>();
  const [waiting, setWaiting] = useState<Notice | null>(null);
  useOnceUncovered(waiting !== null, () => {
    say(waiting);
    setWaiting(null);
  });
  const announce = (next: Notice | null) => {
    if (!next) say(null);
    setWaiting(next);
  };
  return [done, announce] as const;
};

/** Holt die Zeile mit dem Fokus unter der Meldung hervor, zuletzt den Knopf: Die Zeile kann höher sein als der Platz. */
const uncoverFocus = (section: HTMLElement, line: HTMLElement) => {
  const focused = document.activeElement;
  const row = focused?.closest("li");
  // Ein offenes Menü liegt über der Meldung und soll nicht unter dem Zeiger wegrücken.
  if (!row || !section.contains(row) || row.querySelector('[aria-expanded="true"]')) return;
  const [over, under] = [line.getBoundingClientRect(), row.getBoundingClientRect()];
  // Wer inzwischen weitergescrollt hat, bleibt dort.
  if (under.top >= over.bottom || under.bottom <= over.top) return;
  // In Klammern: Neuere Browser geben ein Promise zurück.
  for (const element of [row, focused]) void element?.scrollIntoView?.({ block: "nearest" });
};

/**
 * Die Zeile dafür steht immer da, damit ein Screenreader sie ansagt. Sie haftet beim Scrollen oben und nimmt keinen
 * Platz, damit keine Zeile rutscht (wie die Leiste der Auswahl in files/node-table.tsx). Solange sie zu sehen ist, hält
 * mit `--done` Abstand, was in der Liste den Fokus bekommt (account-row.tsx).
 */
export const DoneNotice = ({
  done,
  section,
}: {
  done: Notice | null;
  section: RefObject<HTMLElement | null>;
}) => {
  const line = useRef<HTMLParagraphElement>(null);
  const shown = done?.look === "shown" ? done.text : null;
  useLayoutEffect(() => {
    const [around, message] = [section.current, line.current];
    if (shown === null || !around || !message) return;
    around.style.setProperty("--done", `calc(${message.offsetHeight}px + 0.75rem)`);
    uncoverFocus(around, message);
    // Ging damit das Menü zu, das die Zeile eben noch hielt. Andere Tasten nicht: Wer scrollt, käme nicht weg.
    const onKey = ({ key }: KeyboardEvent) => {
      // Die Leertaste klickt erst nach diesem Ereignis.
      if (["Escape", "Enter", " "].includes(key)) setTimeout(() => uncoverFocus(around, message));
    };
    around.addEventListener("keyup", onKey);
    return () => {
      around.removeEventListener("keyup", onKey);
      around.style.removeProperty("--done");
    };
  }, [shown, section]);
  return (
    <div className="sticky top-2 z-1 -mb-3 h-0">
      <p
        ref={line}
        role="status"
        className={
          shown === null
            ? "sr-only"
            : "absolute inset-x-0 top-0 m-0 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm shadow [overflow-wrap:anywhere]"
        }
      >
        {done?.text}
      </p>
    </div>
  );
};
