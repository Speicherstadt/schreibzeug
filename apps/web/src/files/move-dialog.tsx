import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Folder } from "lucide-react";
import { useState } from "react";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { useTableNotice } from "./table-notice";

export type MoveDialogProps = { node: FileNode; open: boolean; onClose: () => void };

/** Picks a target folder by walking the tree from where the node is, then moves it there. */
export const MoveDialog = ({ node, open, onClose }: MoveDialogProps) => (
  <Dialog open={open} title={m.move_dialog_title({ name: node.name })} onClose={onClose}>
    {open && <FolderPicker node={node} onClose={onClose} />}
  </Dialog>
);

const FolderPicker = ({ node, onClose }: { node: FileNode; onClose: () => void }) => {
  const { queries, commands, info } = useFiles();
  const table = useTableNotice();
  const [folderId, setFolderId] = useState<string | null>(node.parentId);
  const listing = useQuery(queries.folder(folderId));
  // Aus dem Cache kann der Ordner noch heißen wie vor dem Umbenennen: einmal neu laden, dann gilt der Name.
  const refreshing = listing.isFetching && !listing.isFetchedAfterMount;
  const move = useFileMutation(async (parentId: string | null) => {
    const moved = await commands.update(node.id, { parentId });
    // Erst wenn es gelang, aber bevor die Liste neu lädt. In Suche und „Zuletzt“ bleibt die Zeile in der Liste.
    if (table.list === "folder") table.leaving(node.id);
    return moved;
  });

  const parentOfShown = listing.data?.folder?.parentId ?? null;
  // A folder cannot go into itself; it is left out of the choices.
  const folders = (listing.data?.children ?? []).filter(
    (child) => child.kind === "folder" && child.id !== node.id,
  );
  const here = listing.data?.folder?.name ?? rootLabel(info);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1 text-sm">
        {folderId !== null && (
          <Button variant="ghost" aria-label={m.move_dialog_up()} onClick={() => setFolderId(parentOfShown)}>
            <ChevronLeft size={16} />
          </Button>
        )}
        <span className="truncate font-medium" data-testid="move-target">
          {here}
        </span>
      </div>
      <ul className="m-0 flex max-h-64 min-h-24 list-none flex-col overflow-y-auto rounded-md border border-[var(--border)] p-1">
        {listing.isPending && (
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
              onClick={() => setFolderId(folder.id)}
              className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--muted)]"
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
          {messageOf(move.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          // Ohne geladenen Ordner stünde hier und in der Bestätigung „Meine Dateien“ statt seines Namens.
          disabled={!listing.data || refreshing || folderId === node.parentId}
          busy={move.isPending}
          onClick={() =>
            move.mutateAsync([folderId]).then(
              () => {
                table.announce({
                  look: "shown",
                  text: m.move_dialog_moved({ name: node.name, place: here }),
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
