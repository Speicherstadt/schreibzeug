import { LoaderCircle } from "lucide-react";
import { m } from "../paraglide/messages";
import { useLate } from "../ui/use-late";

export type PastingNoticeProps = {
  /** Bilder aus eingefügtem oder hineingezogenem Inhalt sind noch unterwegs (editor-core `pasting`). */
  pasting: boolean;
  /** Jemand will gehen und wartet darauf (use-leave-after-save.ts). */
  leaving: boolean;
};

/**
 * Sagt, warum das Dokument gerade nichts annimmt oder sich noch nicht schließt, bei schlechter Verbindung
 * im schlimmsten Fall über eine Minute lang. Die Live-Region bleibt immer da, sonst sagte ein Screenreader den Text nicht
 * an (WCAG 4.1.3).
 */
export const PastingNotice = ({ pasting, leaving }: PastingNoticeProps) => {
  const isLate = useLate(pasting);
  const text = leaving ? m.editor_header_pasting_leaving() : isLate ? m.editor_header_pasting() : null;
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
