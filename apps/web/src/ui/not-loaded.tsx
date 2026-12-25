import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

type Asked = { data: unknown; error: Error | null; fetchStatus: "fetching" | "paused" | "idle" };

/**
 * Warum eine Abfrage nichts bringt: ihr Fehler, oder dass sie auf das Netz wartet. Ohne Netz scheitert sie nicht
 * (main.tsx, `networkMode`), `isPending` allein hieße für immer „Lädt …“.
 */
export const whyNotLoaded = (
  { data, error, fetchStatus }: Asked,
  say: (error: unknown) => string = messageOf,
): string | null => {
  if (error) return say(error);
  return data === undefined && fetchStatus === "paused" ? m.client_unreachable() : null;
};

/**
 * Warum etwas nicht geladen ist: der Fehler, oder dass das Netz fehlt. `say` für Abfragen, deren Fehler schon den Satz
 * für die Person enthalten (api/account.ts); `about` sagt dazu, was fehlt, wo der Grund allein missverständlich wäre.
 */
export const NotLoaded = ({
  query,
  say,
  about = ({ reason }) => reason,
}: {
  query: Asked;
  say?: (error: unknown) => string;
  about?: (inputs: { reason: string }) => string;
}) => {
  const reason = whyNotLoaded(query, say);
  return (
    reason && (
      <p role="alert" className="m-0 text-sm text-[var(--danger)]">
        {about({ reason })}
      </p>
    )
  );
};
