import { onlineManager } from "@tanstack/react-query";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { messageOf } from "../api/client";
import { m } from "../paraglide/messages";

type Asked = { data: unknown; error: Error | null; fetchStatus: "fetching" | "paused" | "idle" };

/**
 * Warum eine Abfrage gerade nichts bringt: ihr Fehler, oder dass sie auf das Netz wartet. Ohne Netz scheitert sie nicht
 * (main.tsx, `networkMode`); nach `isPending` allein stünde für immer „Lädt …“ da. `paused` allein heißt nicht „kein
 * Netz“: Zwischen zwei Versuchen ruht sie auch, solange der Tab im Hintergrund ist (query-core retryer.ts, `canContinue`).
 */
export const reasonFor = (
  { data, error, fetchStatus }: Asked,
  say: (error: unknown) => string = messageOf,
): string | null => {
  if (error) return say(error);
  const waitsForNetwork = fetchStatus === "paused" && !onlineManager.isOnline();
  return data === undefined && waitsForNetwork ? m.client_unreachable() : null;
};

const onNetworkChange = (changed: () => void) => onlineManager.subscribe(changed);
const isOnline = () => onlineManager.isOnline();

/**
 * `reasonFor` für etwas, das stehen bleibt: Fragt die Abfrage neu, ist ihr Fehler weg, die Daten fehlen aber noch. Der
 * Grund bleibt so lange: Bei wackeligem Netz käme er sonst immer wieder als neue Zeile, und ein Screenreader läse ihn
 * jedes Mal vor. `of` sagt, wonach gefragt ist, wo das wechselt (der Suchbegriff): Der Grund geht nicht mit.
 */
export const useNotLoaded = (query: Asked, say?: (error: unknown) => string, of = ""): string | null => {
  // Geht das Netz, während die Abfrage schon ruht, ändert sich an ihr nichts.
  useSyncExternalStore(onNetworkChange, isOnline);
  const [last, setLast] = useState<{ of: string; reason: string | null }>({ of, reason: null });
  const kept = query.data === undefined && last.of === of ? last.reason : null;
  const reason = reasonFor(query, say) ?? kept;
  if (reason !== last.reason || of !== last.of) setLast({ of, reason });
  return reason;
};

/**
 * Warum etwas nicht geladen ist: der Fehler, oder dass das Netz fehlt. `say` für Abfragen, deren Fehler schon den Satz
 * für die Person enthalten (api/account.ts); `about` sagt dazu, was fehlt, wo der Grund allein missverständlich wäre;
 * `children` steht da, solange es noch keinen Grund gibt.
 */
export const NotLoaded = ({
  query,
  say,
  about = ({ reason }) => reason,
  children = null,
}: {
  query: Asked;
  say?: (error: unknown) => string;
  about?: (inputs: { reason: string }) => string;
  children?: ReactNode;
}) => {
  const reason = useNotLoaded(query, say);
  // Mit `key` eine neue Zeile: Sonst machte React aus der Lade-Zeile in `children` die Meldung, und die bliebe oft stumm.
  return reason ? (
    <p key="reason" role="alert" className="m-0 text-sm text-[var(--danger)]">
      {about({ reason })}
    </p>
  ) : (
    children
  );
};
