import { type RefObject, useRef, useState } from "react";
import type { Notice } from "../files/table-notice";
import { FLOATING_NOTE, FloatingNote, useFloatingMessage } from "../ui/floating-message";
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
  useFloatingMessage(section, line, shown);
  return (
    <div className="sticky top-2 z-1 -mb-3 h-0">
      <p
        ref={line}
        role="status"
        className={shown === null ? "sr-only" : `absolute inset-x-0 top-0 ${FLOATING_NOTE}`}
      >
        {shown === null ? done?.text : <FloatingNote>{shown}</FloatingNote>}
      </p>
    </div>
  );
};
