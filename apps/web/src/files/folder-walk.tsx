import type { FileNode } from "@schreibzeug/files-api";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { rootLabel, useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { reasonFor, useNotLoaded } from "../ui/not-loaded";
import { isGone } from "./table-notice";

/** Durch die Ordner gehen, in den Dialogen „Verschieben“ und „Empfänger wählen“. */

/** Ein Ordner, wie er sich zeigt, bevor er geladen ist: Name und Ordner darüber, soweit bekannt; `id` leer: ganz oben. */
type Place = { id: string | null; name?: string | undefined; parent?: Place | undefined };

/** Der ganze Weg nach oben, damit jede Ebene auch dann ein Schritt ist, wenn danach kein Ordner mehr lädt. */
const aboveOf = (folder: FileNode, path: readonly FileNode[]): Place =>
  path
    .filter(({ id }) => id !== folder.id)
    .reduce<Place>((parent, { id, name }) => ({ id, name, parent }), { id: null });

/** Statt der Liste, wenn der Ordner sich nicht laden lässt. */
const Unloaded = ({ reason, onRetry }: { reason: string; onRetry: (() => void) | undefined }) => (
  <li className="flex flex-col items-start gap-2 p-2 text-sm">
    <p role="alert" className="m-0 text-[var(--danger)]">
      {reason}
    </p>
    {/* Ohne Netz wartet die Abfrage (TanStack Query, Network Mode); sie lädt von selbst, sobald es wieder da ist. */}
    {onRetry && (
      <Button variant="outline" className={TOUCH_SIZE} onClick={onRetry}>
        {m.move_dialog_retry()}
      </Button>
    )}
  </li>
);

type UnloadedOptions = {
  /** Der gezeigte Ordner: Sein Grund geht nicht zum nächsten mit. */
  folderId: string | null;
  /** Der Grund bleibt stehen, bis die Antwort da ist (ui/not-loaded.tsx), statt beim neuen Versuch zu gehen. */
  keepReason: boolean;
};

/**
 * Was statt der Liste dasteht, wenn ihr Ordner sich nicht laden lässt, sonst null. Lädt er von selbst, geht „Noch
 * einmal“: Lag der Fokus darauf, geht er an die Liste statt auf die Seite.
 */
const useUnloaded = (
  listing: UseQueryResult<unknown>,
  list: RefObject<HTMLElement | null>,
  { folderId, keepReason }: UnloadedOptions,
): ReactNode => {
  const kept = useNotLoaded(listing, undefined, folderId ?? "");
  const now = listing.data ? null : reasonFor(listing);
  const reason = keepReason ? !listing.data && kept : now && (listing.error ? now : m.move_dialog_offline());
  const canRetry = now !== null && listing.error !== null && !isGone(listing.error);
  useEffect(() => {
    if (!canRetry) return;
    return () => {
      if (document.activeElement === document.body) list.current?.focus();
    };
  }, [list, canRetry]);
  const retry = () => {
    void listing.refetch();
    list.current?.focus();
  };
  return reason ? (
    <Unloaded key={folderId ?? ""} reason={reason} onRetry={canRetry ? retry : undefined} />
  ) : null;
};

/**
 * Geht vom Ordner `start` aus durch den Baum. `here` ist der Name des gezeigten Ordners, leer, solange unbekannt; `up`
 * fehlt, solange der Weg nach oben unbekannt ist; `list` ist die Liste, `unloaded` steht statt ihr da.
 */
export const useFolderWalk = (start: string | null, { keepReason = false } = {}) => {
  const { queries, info } = useFiles();
  const [place, setPlace] = useState<Place>({ id: start });
  const listing = useQuery(queries.folder(place.id));
  const here = place.id === null ? rootLabel(info) : (listing.data?.folder?.name ?? place.name);
  const loaded = listing.data;
  /** Der Ordner darüber: aus der Antwort, sonst der, aus dem man kam; leer, solange keines von beiden da ist. */
  const above = loaded?.folder ? aboveOf(loaded.folder, loaded.path) : place.parent;
  const list = useRef<HTMLUListElement>(null);
  const unloaded = useUnloaded(listing, list, { folderId: place.id, keepReason });
  // Der Knopf, der dorthin führt, geht mit der alten Liste: Der Fokus geht an die neue, die nach dem Ordner heißt.
  // Erst wenn sie ihren neuen Namen hat, sonst läse ein Screenreader den alten vor.
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (opened > 0) list.current?.focus();
  }, [opened]);
  const go = (next: Place) => {
    setPlace(next);
    setOpened((count) => count + 1);
  };
  // Ist unbekannt, was darüber liegt, bleibt nach einem Fehler der Weg ganz nach oben.
  const up = above || unloaded ? () => go(above ?? { id: null }) : undefined;
  const into = ({ id, name }: FileNode) => go({ id, name, parent: { ...place, name: here } });
  return { folderId: place.id, listing, here, list, unloaded, up, into };
};
