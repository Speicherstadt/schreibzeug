import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";

/** Schneller ist ein Einfügen meist fertig; die Zeile blitzte dann nur auf. */
const DELAY_MS = 700;

export type PastingNoticeProps = {
  /** Bilder aus eingefügtem oder hineingezogenem Inhalt sind noch unterwegs (editor-core `pasting`). */
  pasting: boolean;
  /** Jemand will gehen und wartet darauf (use-stay-while-pasting.ts). */
  leaving: boolean;
};

/**
 * Sagt, warum das Dokument gerade nichts annimmt oder sich noch nicht schließt, bei schlechter Verbindung
 * im schlimmsten Fall über eine Minute lang. Die Live-Region bleibt immer da, sonst sagte ein Screenreader den Text nicht
 * an (WCAG 4.1.3).
 */
export const PastingNotice = ({ pasting, leaving }: PastingNoticeProps) => {
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    if (!pasting) return;
    const timer = setTimeout(() => setIsLate(true), DELAY_MS);
    return () => {
      clearTimeout(timer);
      setIsLate(false);
    };
  }, [pasting]);
  const text = leaving
    ? m.editor_header_pasting_leaving()
    : pasting && isLate
      ? m.editor_header_pasting()
      : null;
  return (
    <p
      role="status"
      className="m-0 flex items-center gap-1.5 text-xs text-[var(--muted-foreground)] empty:sr-only"
    >
      {text && (
        <>
          <LoaderCircle size={12} className="shrink-0 animate-spin motion-reduce:animate-none" />
          {text}
        </>
      )}
    </p>
  );
};
