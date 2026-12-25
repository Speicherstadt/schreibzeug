import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

type Asked = { data: unknown; error: Error | null; fetchStatus: "fetching" | "paused" | "idle" };

/** Warum etwas nicht geladen ist: der Fehler, oder dass das Netz fehlt. */
export const NotLoaded = ({ query: { data, error, fetchStatus } }: { query: Asked }) => {
  // Ohne Netz scheitert eine Abfrage nicht, sie wartet (main.tsx, `networkMode`).
  const waiting = data === undefined && fetchStatus === "paused";
  const reason = error ? messageOf(error) : waiting ? m.client_unreachable() : null;
  return (
    reason && (
      <p role="alert" className="m-0 text-sm text-[var(--danger)]">
        {reason}
      </p>
    )
  );
};
