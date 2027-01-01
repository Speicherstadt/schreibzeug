import { m } from "../paraglide/messages";
import { useLate } from "../ui/use-late";

/**
 * Sagt, dass ein Befehl auf jemand anderen wartet (editor-core sheet-lock.ts). Die Live-Region bleibt immer da, sonst
 * sagte ein Screenreader den Text nicht an (WCAG 4.1.3).
 */
export const WaitingNote = ({ isWaiting }: { isWaiting: boolean }) => (
  <p role="status" className="m-0 text-xs text-[var(--muted-foreground)] empty:sr-only">
    {useLate(isWaiting) && m.sheet_tabs_waiting()}
  </p>
);
