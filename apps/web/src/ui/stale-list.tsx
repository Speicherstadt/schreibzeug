import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

/**
 * Steht über einer Liste von vorhin, die sich nicht neu laden ließ: Wer Zugang hat, könnte sich seitdem geändert haben.
 * Ein Hinweis, keine Warnung, denn was jemand hier auslöste und nicht ging, meldet sich selbst.
 */
export const StaleList = ({ query }: { query: { data: unknown; error: Error | null } }) =>
  query.error &&
  query.data !== undefined && (
    <p role="status" className="m-0 text-sm text-[var(--muted-foreground)]">
      {m.common_stale_list({ reason: messageOf(query.error) })}
    </p>
  );
