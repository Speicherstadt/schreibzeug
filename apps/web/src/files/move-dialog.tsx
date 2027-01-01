import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Folder } from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { wasLost } from "../api/lost";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { FOCUS_RING } from "../ui/focus-ring";
import { useShown } from "../ui/use-shown";
import { useBulkActions } from "./bulk-actions";
import { isGone, reportFailure, shortName, useTableNotice } from "./table-notice";

export type MoveDialogProps = { node: FileNode; open: boolean; onClose: () => void };

/** Ein Ordner, wie er sich zeigt, bevor er geladen ist: Name und Ordner darüber, soweit bekannt; `id` leer: ganz oben. */
type Place = { id: string | null; name?: string | undefined; parent?: Place | undefined };

/** Picks a target folder by walking the tree from where the node is, then moves it there. */
export const MoveDialog = ({ node, open, onClose }: MoveDialogProps) => (
  <Dialog open={open} title={m.move_dialog_title({ name: node.name })} onClose={onClose}>
    {open && <MoveOne node={node} onClose={onClose} />}
  </Dialog>
);

/** Dasselbe für die Auswahl; was scheitert, steht danach über der Liste (bulk-actions.ts). */
export const MoveManyDialog = ({
  nodes,
  open,
  onClose,
}: {
  nodes: readonly FileNode[];
  open: boolean;
  onClose: () => void;
}) => (
  <Dialog
    open={open}
    title={
      nodes.length === 1 && nodes[0]
        ? m.move_dialog_title({ name: nodes[0].name })
        : m.move_dialog_title_many({ count: String(nodes.length) })
    }
    onClose={onClose}
  >
    {open && <MoveMany nodes={nodes} onClose={onClose} />}
  </Dialog>
);

/** Was der Dialog vom Verschieben weiß, gleich ob ein Eintrag geht oder mehrere. */
type Moving = {
  isIdle: boolean;
  isPending: boolean;
  /** Woran es scheiterte, solange der Dialog es zeigt. */
  failure: string | null;
  reset: () => void;
  moveTo: (parentId: string | null, place: string) => void;
};

/** Der ganze Weg nach oben, damit jede Ebene auch dann ein Schritt ist, wenn danach kein Ordner mehr lädt. */
const aboveOf = (folder: FileNode, path: readonly FileNode[]): Place =>
  path
    .filter(({ id }) => id !== folder.id)
    .reduce<Place>((parent, { id, name }) => ({ id, name, parent }), { id: null });

/** Geht vom Ordner des Eintrags aus durch den Baum; `here` ist der Name des gezeigten Ordners, leer, solange unbekannt. */
const useFolderWalk = (start: string | null) => {
  const { queries, info } = useFiles();
  const [place, setPlace] = useState<Place>({ id: start });
  const listing = useQuery(queries.folder(place.id));
  const here = place.id === null ? rootLabel(info) : (listing.data?.folder?.name ?? place.name);
  const loaded = listing.data;
  /** Der Ordner darüber: aus der Antwort, sonst der, aus dem man kam; leer, solange keines von beiden da ist. */
  const above = loaded?.folder ? aboveOf(loaded.folder, loaded.path) : place.parent;
  const into = ({ id, name }: FileNode): Place => ({ id, name, parent: { ...place, name: here } });
  return { folderId: place.id, listing, here, above, into, go: setPlace };
};

/** Statt der Liste, wenn der Ordner sich nicht laden lässt. */
const Unloaded = ({ error, onRetry }: { error: Error | null; onRetry: (() => void) | undefined }) => (
  <li className="flex flex-col items-start gap-2 p-2 text-sm">
    <p role="alert" className="m-0 text-[var(--danger)]">
      {error ? messageOf(error) : m.move_dialog_offline()}
    </p>
    {/* Ohne Netz wartet die Abfrage (TanStack Query, Network Mode); sie lädt von selbst, sobald es wieder da ist. */}
    {onRetry && (
      <Button variant="outline" className={TOUCH_SIZE} onClick={onRetry}>
        {m.move_dialog_retry()}
      </Button>
    )}
  </li>
);

const FolderRow = ({ name, disabled, onOpen }: { name: string; disabled: boolean; onOpen: () => void }) => (
  <li>
    <button
      type="button"
      aria-label={m.move_dialog_open_folder({ name })}
      disabled={disabled}
      onClick={onOpen}
      className="flex h-9 max-sm:h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--muted)] disabled:opacity-40"
    >
      <Folder size={16} className="shrink-0 text-[var(--muted-foreground)]" aria-hidden />
      <span className="flex-1 truncate">{name}</span>
      <ChevronRight size={14} className="text-[var(--muted-foreground)]" aria-hidden />
    </button>
  </li>
);

const Note = ({ children }: { children: string }) => (
  <li className="p-2 text-sm text-[var(--muted-foreground)]">{children}</li>
);

/** Das Ziel und der Weg nach oben; ohne `onUp` geht er gerade nicht, behält aber den Fokus. */
const TargetRow = ({
  id,
  name,
  top,
  onUp,
}: {
  id: string;
  name: string;
  top: boolean;
  onUp: (() => void) | undefined;
}) => (
  <div className="flex items-center gap-1 text-sm">
    {!top && (
      <Button
        variant="ghost"
        className={`${TOUCH_SIZE} aria-disabled:opacity-40`}
        aria-label={m.move_dialog_up()}
        aria-disabled={!onUp || undefined}
        onClick={onUp}
      >
        <ChevronLeft size={16} />
      </Button>
    )}
    <span id={id} className="min-w-0 font-medium [overflow-wrap:anywhere]" data-testid="move-target">
      {name}
    </span>
  </div>
);

/** Lädt der Ordner von selbst, geht „Noch einmal“: Lag der Fokus darauf, geht er an die Liste statt auf die Seite. */
const useFocusAfterRetry = (list: RefObject<HTMLElement | null>, canRetry: boolean) =>
  useEffect(() => {
    if (!canRetry) return;
    return () => {
      if (document.activeElement === document.body) list.current?.focus();
    };
  }, [list, canRetry]);

/**
 * Verschiebt den Eintrag und sagt, was daraus wurde: über der Liste, oder im Dialog (`move.isError`), solange er
 * offen ist. `isUnsure`: Dieser Versuch oder einer davor hat vielleicht gewirkt.
 */
const useMove = (node: FileNode, onClose: () => void): Moving => {
  const { commands } = useFiles();
  const table = useTableNotice();
  const move = useFileMutation(
    async (parentId: string | null) => {
      const moved = await commands.update(node.id, { parentId });
      // Erst wenn es gelang, aber bevor die Liste neu lädt. In Suche und „Zuletzt“ bleibt die Zeile in der Liste.
      if (table.list === "folder") table.leaving(node.id);
      return moved;
    },
    { waitForLists: false },
  );
  const shown = useShown();
  /** Wohin der Eintrag vielleicht schon verschoben ist. */
  const [unsure, setUnsure] = useState<readonly (string | null)[]>([]);
  const moveTo = (parentId: string | null, place: string) => {
    move.mutateAsync([parentId]).then(
      () => {
        const text = m.move_dialog_moved({ name: node.name, place });
        table.announce({ look: "shown", text });
        if (shown.current) onClose();
      },
      (error) => {
        // Sonst zeigt ihn der Dialog (`move.isError`). Mit der Zeile ginge er, und nach „Abbrechen“ ist er schon zu.
        // Ging nur die Antwort verloren, geht die Zeile vielleicht mit der neuen Liste: Dann steht es an beiden Stellen.
        const isOpen = shown.current;
        if (wasLost(error)) setUnsure([...unsure, parentId]);
        else if (isApiFailure(error)) {
          // Die Absage gilt auch für die Versuche davor in denselben Ordner. Die in andere können gewirkt haben, und ohne
          // Netz ging dieser nicht hinaus: Dann bleibt es offen.
          const open = unsure.filter((into) => into !== parentId);
          setUnsure(open);
          if (open.length === 0) table.refused(node.id);
        }
        if (!isGone(error) && !wasLost(error) && isOpen) return;
        if (wasLost(error) && table.list === "folder") table.leaving(node.id);
        reportFailure(table, node, m.node_actions_move_failed, m.node_actions_move_unsure)(error);
        if (isGone(error) && isOpen) onClose();
      },
    );
  };
  const isUnsure = wasLost(move.error) || (unsure.length > 0 && !isApiFailure(move.error));
  const failureText = (error: Error) =>
    isUnsure
      ? m.node_actions_move_unsure({ name: shortName(node.name) })
      : m.move_dialog_failed({ reason: messageOf(error) });
  return {
    isIdle: move.isIdle,
    isPending: move.isPending,
    failure: move.error && failureText(move.error),
    reset: move.reset,
    moveTo,
  };
};

const MoveOne = ({ node, onClose }: { node: FileNode; onClose: () => void }) => (
  <FolderPicker nodes={[node]} move={useMove(node, onClose)} onClose={onClose} />
);

const MoveMany = ({ nodes, onClose }: { nodes: readonly FileNode[]; onClose: () => void }) => {
  const table = useTableNotice();
  const { move } = useBulkActions();
  const shown = useShown();
  const [isPending, setPending] = useState(false);
  const moveTo = async (parentId: string | null, place: string) => {
    setPending(true);
    await move(table, nodes, { id: parentId, name: place });
    if (shown.current) onClose();
  };
  const moving = { isIdle: !isPending, isPending, failure: null, reset: () => {}, moveTo };
  return <FolderPicker nodes={nodes} move={moving} onClose={onClose} />;
};

const FolderPicker = ({
  nodes,
  move,
  onClose,
}: {
  /** Alle aus einem Ordner. */
  nodes: readonly FileNode[];
  move: Moving;
  onClose: () => void;
}) => {
  const from = nodes[0]?.parentId ?? null;
  const { folderId, listing, here, above, into, go } = useFolderWalk(from);
  const unloaded = !listing.data && (listing.isError || listing.fetchStatus === "paused");
  const canRetry = unloaded && listing.error !== null && !isGone(listing.error);
  // Aus dem Cache kann der Ordner noch heißen wie vor dem Umbenennen: einmal neu laden, dann gilt der Name.
  // Nach einem Fehler laden die Listen auch neu; das sperrt den Knopf nicht, sonst verlöre er den Fokus.
  const refreshing = move.isIdle && listing.isFetching && !listing.isFetchedAfterMount;
  const targetId = useId();
  const list = useRef<HTMLUListElement>(null);
  useFocusAfterRetry(list, canRetry);
  /** Der Knopf, der dorthin führt, geht mit der alten Liste: Der Fokus geht an die neue, die nach dem Ordner heißt. */
  const open = (next: Place) => {
    move.reset();
    go(next);
    setOpened((count) => count + 1);
  };
  // Erst wenn die Liste ihren neuen Namen hat, sonst läse ein Screenreader den alten vor.
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (opened > 0) list.current?.focus();
  }, [opened]);
  const moveHere = () => move.moveTo(folderId, here ?? "");
  // A folder cannot go into itself; what moves is left out of the choices.
  const folders = (listing.data?.children ?? []).filter(
    (child) => child.kind === "folder" && !nodes.some(({ id }) => id === child.id),
  );

  return (
    <div className="flex flex-col gap-3">
      <TargetRow
        id={targetId}
        name={here ?? m.move_dialog_unknown_folder()}
        // Ist unbekannt, was darüber liegt, bleibt nach einem Fehler der Weg ganz nach oben.
        onUp={!move.isPending && (above || unloaded) ? () => open(above ?? { id: null }) : undefined}
        top={folderId === null}
      />
      <ul
        ref={list}
        tabIndex={-1}
        aria-labelledby={targetId}
        className={`m-0 flex max-h-64 min-h-24 list-none flex-col overflow-y-auto rounded-md border border-[var(--border)] p-1 ${FOCUS_RING}`}
      >
        {unloaded && (
          <Unloaded
            error={listing.error}
            onRetry={
              canRetry
                ? () => {
                    void listing.refetch();
                    list.current?.focus();
                  }
                : undefined
            }
          />
        )}
        {listing.isPending && !unloaded && <Note>{m.move_dialog_loading()}</Note>}
        {listing.data && folders.length === 0 && <Note>{m.move_dialog_no_subfolders()}</Note>}
        {folders.map((folder) => (
          <FolderRow
            key={folder.id}
            name={folder.name}
            disabled={move.isPending}
            onOpen={() => open(into(folder))}
          />
        ))}
      </ul>
      {move.failure && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {move.failure}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" className={TOUCH_SIZE} onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          className={TOUCH_SIZE}
          // Ohne geladenen Ordner stünde sein Name noch nicht fest, der hier und in der Bestätigung steht.
          disabled={!listing.data || folderId === from}
          busy={move.isPending || refreshing}
          onClick={moveHere}
        >
          {m.move_dialog_move_here()}
        </Button>
      </div>
    </div>
  );
};
