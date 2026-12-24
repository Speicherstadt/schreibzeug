import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";

/** Schneller ist ein Einfügen meist fertig; die Zeile blitzte dann nur auf. */
const DELAY_MS = 700;

/**
 * Sagt, warum das Dokument gerade nichts annimmt: Bilder aus eingefügtem oder hineingezogenem Inhalt
 * sind noch unterwegs, bei schlechter Verbindung bis zu einer halben Minute (editor-core `pasting`).
 */
export const PastingNotice = ({ pasting }: { pasting: boolean }) => {
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    if (!pasting) return;
    const timer = setTimeout(() => setIsShown(true), DELAY_MS);
    return () => {
      clearTimeout(timer);
      setIsShown(false);
    };
  }, [pasting]);
  if (!pasting || !isShown) return null;
  return (
    <p role="status" className="m-0 flex items-center gap-1.5 text-xs text-[var(--muted-foreground)]">
      <LoaderCircle size={12} className="shrink-0 animate-spin" />
      {m.editor_header_pasting()}
    </p>
  );
};
