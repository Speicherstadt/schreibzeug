import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";

/** Meist ist es schneller vorbei; die Zeile blitzte dann nur auf. */
const DELAY_MS = 700;

export type WaitingNoticeProps = {
  /** Bilder aus eingefügtem oder hineingezogenem Inhalt sind noch unterwegs (editor-core `pasting`). */
  pasting: boolean;
  /** Getipptes wartet, weil jemand anderes den Absatz bearbeitet (editor-core `textWaiting`). */
  textWaiting: boolean;
  /** Jemand will gehen und wartet darauf (use-stay-while-waiting.ts). */
  leaving: boolean;
};

const textOf = ({ pasting, leaving }: WaitingNoticeProps) => {
  if (pasting) return leaving ? m.editor_header_pasting_leaving() : m.editor_header_pasting();
  return leaving ? m.editor_header_text_waiting_leaving() : m.editor_header_text_waiting();
};

/**
 * Sagt, warum das Dokument gerade nichts annimmt oder sich noch nicht schließt, im schlimmsten Fall über
 * eine Minute lang. Die Live-Region bleibt immer da, sonst sagte ein Screenreader den Text nicht an
 * (WCAG 4.1.3).
 */
export const WaitingNotice = (props: WaitingNoticeProps) => {
  const { pasting, textWaiting, leaving } = props;
  const isWaiting = pasting || textWaiting;
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setTimeout(() => setIsLate(true), DELAY_MS);
    return () => {
      clearTimeout(timer);
      setIsLate(false);
    };
  }, [isWaiting]);
  const text = isWaiting && (isLate || leaving) ? textOf(props) : null;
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
