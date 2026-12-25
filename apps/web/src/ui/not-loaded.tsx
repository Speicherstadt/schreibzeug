import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

type Asked = { data: unknown; error: Error | null; fetchStatus: "fetching" | "paused" | "idle" };

/**
 * Warum etwas nicht geladen ist: der Fehler, oder dass das Netz fehlt. `say` für Abfragen, deren Fehler schon den Satz
 * für die Person enthalten (api/account.ts); `about` sagt dazu, was fehlt, wo der Grund allein missverständlich wäre.
 */
export const NotLoaded = ({
  query: { data, error, fetchStatus },
  say = messageOf,
  about = ({ reason }) => reason,
}: {
  query: Asked;
  say?: (error: unknown) => string;
  about?: (inputs: { reason: string }) => string;
}) => {
  // Ohne Netz scheitert eine Abfrage nicht, sie wartet (main.tsx, `networkMode`).
  const waiting = data === undefined && fetchStatus === "paused";
  const reason = error ? say(error) : waiting ? m.client_unreachable() : null;
  return (
    reason && (
      <p role="alert" className="m-0 text-sm text-[var(--danger)]">
        {about({ reason })}
      </p>
    )
  );
};
