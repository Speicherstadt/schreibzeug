import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Folder } from "lucide-react";
import { useId, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { FOCUS_RING } from "../ui/focus-ring";
import { useTableNotice } from "./table-notice";

export type MoveDialogProps = { node: FileNode; open: boolean; onClose: () => void };

/** Ein Ordner, wie er sich zeigt, bevor er geladen ist: Name und Ordner darüber, soweit bekannt; `id` leer: ganz oben. */
type Place = { id: string | null; name?: string | undefined; parent?: Place | undefined };

/** Picks a target folder by walking the tree from where the node is, then moves it there. */
export const MoveDialog = ({ node, open, onClose }: MoveDialogProps) => (
  <Dialog open={open} title={m.move_dialog_title({ name: node.name })} onClose={onClose}>
    {open && <FolderPicker node={node} onClose={onClose} />}
  </Dialog>
);

const FolderPicker = ({ node, onClose }: { node: FileNode; onClose: () => void }) => {
  const { queries, commands, info } = useFiles();
  const table = useTableNotice();
  const [place, setPlace] = useState<Place>({ id: node.parentId });
  const folderId = place.id;
  const listing = useQuery(queries.folder(folderId));
  // Ohne Netz wartet die Abfrage (TanStack Query, Network Mode); sie lädt von selbst, sobald es wieder da ist.
  const offline = listing.fetchStatus === "paused";
  const unloaded = !listing.data && (listing.isError || offline);
  // Aus dem Cache kann der Ordner noch heißen wie vor dem Umbenennen: einmal neu laden, dann gilt der Name.
  const refreshing = listing.isFetching && !listing.isFetchedAfterMount;
  const move = useFileMutation(
    async (parentId: string | null) => {
      const moved = await commands.update(node.id, { parentId });
      // Erst wenn es gelang, aber bevor die Liste neu lädt. In Suche und „Zuletzt“ bleibt die Zeile in der Liste.
      if (table.list === "folder") table.leaving(node.id);
      return moved;
    },
    { waitForLists: false },
  );

  const targetId = useId();
  const list = useRef<HTMLUListElement>(null);
  /** Der Knopf, der dorthin führt, geht mit der alten Liste: Der Fokus geht an die neue, die nach dem Ordner heißt. */
  const go = (next: Place) => {
    move.reset();
    setPlace(next);
    list.current?.focus();
  };
  const above = (): Place => {
    const parentId = listing.data?.folder?.parentId;
    if (parentId === undefined || parentId === place.parent?.id) return place.parent ?? { id: null };
    return { id: parentId };
  };
  // A folder cannot go into itself; it is left out of the choices.
  const folders = (listing.data?.children ?? []).filter(
    (child) => child.kind === "folder" && child.id !== node.id,
  );
  const here = folderId === null ? rootLabel(info) : (listing.data?.folder?.name ?? place.name);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1 text-sm">
        {folderId !== null && (
          <Button
            variant="ghost"
            className={TOUCH_SIZE}
            aria-label={m.move_dialog_up()}
            disabled={move.isPending}
            onClick={() => go(above())}
          >
            <ChevronLeft size={16} />
          </Button>
        )}
        <span id={targetId} className="truncate font-medium" data-testid="move-target">
          {here ?? (unloaded && m.move_dialog_unknown_folder())}
        </span>
      </div>
      <ul
        ref={list}
        tabIndex={-1}
        aria-labelledby={targetId}
        className={`m-0 flex max-h-64 min-h-24 list-none flex-col overflow-y-auto rounded-md border border-[var(--border)] p-1 ${FOCUS_RING}`}
      >
        {unloaded && (
          <li className="flex flex-col items-start gap-2 p-2 text-sm">
            <p role="alert" className="m-0 text-[var(--danger)]">
              {offline ? m.client_unreachable() : messageOf(listing.error)}
            </p>
            {!offline && (
              <Button
                variant="outline"
                className={TOUCH_SIZE}
                onClick={() => {
                  void listing.refetch();
                  list.current?.focus();
                }}
              >
                {m.move_dialog_retry()}
              </Button>
            )}
          </li>
        )}
        {listing.isPending && !unloaded && (
          <li className="p-2 text-sm text-[var(--muted-foreground)]">{m.move_dialog_loading()}</li>
        )}
        {listing.data && folders.length === 0 && (
          <li className="p-2 text-sm text-[var(--muted-foreground)]">{m.move_dialog_no_subfolders()}</li>
        )}
        {folders.map((folder) => (
          <li key={folder.id}>
            <button
              type="button"
              aria-label={m.move_dialog_open_folder({ name: folder.name })}
              disabled={move.isPending}
              onClick={() => go({ id: folder.id, name: folder.name, parent: { ...place, name: here } })}
              className="flex h-9 max-sm:h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--muted)]"
            >
              <Folder size={16} className="shrink-0 text-[var(--muted-foreground)]" aria-hidden />
              <span className="flex-1 truncate">{folder.name}</span>
              <ChevronRight size={14} className="text-[var(--muted-foreground)]" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {move.isError && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {m.move_dialog_failed({ reason: messageOf(move.error) })}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" className={TOUCH_SIZE} onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          className={TOUCH_SIZE}
          // Ohne geladenen Ordner stünde hier und in der Bestätigung „Meine Dateien“ statt seines Namens.
          disabled={!listing.data || refreshing || folderId === node.parentId || move.isPending}
          onClick={() =>
            move.mutateAsync([folderId]).then(
              () => {
                table.announce({
                  look: "shown",
                  text: m.move_dialog_moved({ name: node.name, place: here ?? "" }),
                });
                onClose();
              },
              () => {}, // Den Fehler zeigt der Dialog (`move.isError`).
            )
          }
        >
          {m.move_dialog_move_here()}
        </Button>
      </div>
    </div>
  );
};
