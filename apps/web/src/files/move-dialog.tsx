import type { FileNode } from "@schreibzeug/files-api";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Folder } from "lucide-react";
import { useState } from "react";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

export type MoveDialogProps = {
  /** What moves, all from one folder. */
  nodes: FileNode[];
  open: boolean;
  onClose: () => void;
  /** Moves the nodes into the chosen folder; a failure it throws stays in the dialog. */
  onMove: (parentId: string | null) => Promise<void>;
};

/** Picks a target folder by walking the tree from where the nodes are, then moves them there. */
export const MoveDialog = ({ nodes, open, onClose, onMove }: MoveDialogProps) => (
  <Dialog
    open={open}
    title={
      nodes.length === 1 && nodes[0]
        ? m.move_dialog_title({ name: nodes[0].name })
        : m.move_dialog_title_many({ count: String(nodes.length) })
    }
    onClose={onClose}
  >
    {open && <FolderPicker nodes={nodes} onClose={onClose} onMove={onMove} />}
  </Dialog>
);

const FolderPicker = ({ nodes, onClose, onMove }: Omit<MoveDialogProps, "open">) => {
  const { queries, info } = useFiles();
  const from = nodes[0]?.parentId ?? null;
  const [folderId, setFolderId] = useState<string | null>(from);
  const listing = useQuery(queries.folder(folderId));
  const [moving, setMoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const parentOfShown = listing.data?.folder?.parentId ?? null;
  // A folder cannot go into itself; the ones that move are left out of the choices.
  const folders = (listing.data?.children ?? []).filter(
    (child) => child.kind === "folder" && !nodes.some((node) => node.id === child.id),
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
      {failure && (
        <p role="alert" className="m-0 text-sm text-red-600 dark:text-red-400">
          {failure}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          disabled={folderId === from || moving}
          onClick={async () => {
            setMoving(true);
            try {
              await onMove(folderId);
              onClose();
            } catch (error) {
              setFailure(messageOf(error));
              setMoving(false);
            }
          }}
        >
          {m.move_dialog_move_here()}
        </Button>
      </div>
    </div>
  );
};
