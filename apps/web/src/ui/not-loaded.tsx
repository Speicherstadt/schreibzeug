import { type ReactNode, useState } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

type Asked = { data: unknown; error: Error | null; fetchStatus: "fetching" | "paused" | "idle" };

/**
 * Warum etwas nicht geladen ist: der Fehler, oder dass das Netz fehlt. `say` für Abfragen, deren Fehler schon den Satz
 * für die Person enthalten (api/account.ts); `about` sagt dazu, was fehlt, wo der Grund allein missverständlich wäre;
 * `children` steht da, solange es noch keinen Grund gibt.
 */
export const NotLoaded = ({
  query: { data, error, fetchStatus },
  say = messageOf,
  about = ({ reason }) => reason,
  children = null,
}: {
  query: Asked;
  say?: (error: unknown) => string;
  about?: (inputs: { reason: string }) => string;
  children?: ReactNode;
}) => {
  // Ohne Netz scheitert eine Abfrage nicht, sie wartet (main.tsx, `networkMode`).
  const waiting = data === undefined && fetchStatus === "paused";
  const reason = error ? say(error) : waiting ? m.client_unreachable() : null;
  // Fragt die Abfrage neu, ist ihr Fehler weg, die Daten fehlen aber noch. Der Grund bleibt so lange stehen: Bei
  // wackeligem Netz käme er sonst immer wieder als neue Zeile, und ein Screenreader läse ihn jedes Mal vor.
  const [last, setLast] = useState(reason);
  if (reason && reason !== last) setLast(reason);
  const shown = reason ?? (data === undefined ? last : null);
  // Mit `key` eine neue Zeile: Sonst machte React aus der Lade-Zeile in `children` die Meldung, und die bliebe oft stumm.
  return shown ? (
    <p key="reason" role="alert" className="m-0 text-sm text-[var(--danger)]">
      {about({ reason: shown })}
    </p>
  ) : (
    children
  );
};
