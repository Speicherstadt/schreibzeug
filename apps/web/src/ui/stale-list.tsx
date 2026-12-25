import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

export type Listed = { data: unknown; error: Error | null; fetchStatus: "fetching" | "paused" | "idle" };

/**
 * Steht über einer Liste von vorhin, die sich nicht neu laden ließ: Wer Zugang hat, könnte sich seitdem geändert haben.
 * Ein Hinweis, keine Warnung, denn was jemand hier auslöste und nicht ging, meldet sich selbst.
 */
export const StaleList = ({ query: { data, error, fetchStatus } }: { query: Listed }) => {
  if (data === undefined) return null;
  // Ohne Netz scheitert eine Abfrage nicht, sie wartet (main.tsx, `networkMode`).
  const reason = error ? messageOf(error) : fetchStatus === "paused" ? m.client_unreachable() : null;
  return (
    reason && (
      <p role="status" className="m-0 text-sm text-[var(--muted-foreground)]">
        {m.common_stale_list({ reason })}
      </p>
    )
  );
};
