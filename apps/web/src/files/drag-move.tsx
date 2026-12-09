import type { FileNode } from "@schreibzeug/files-api";
import { createContext, type DragEvent, useContext, useEffect, useState } from "react";

/**
 * Rows on their way to another folder (node-table.tsx): which, and what a drop on a folder does.
 * Only in a table whose rows can be selected; elsewhere there is nothing to drag.
 */
export type DragMoveContext = {
  dragged: FileNode[] | null;
  start: (nodes: FileNode[]) => void;
  end: () => void;
  drop: (nodes: FileNode[], parentId: string | null) => void;
};

export const DragMove = createContext<DragMoveContext | null>(null);

export const useDragMove = () => useContext(DragMove);

/** Whether the drop would be taken (`ready`) or is refused, for the look of the target. */
export type DropState = "ready" | "refused";

/**
 * A folder row or a link of the path that takes dragged rows into `parentId` when `allows` them.
 * A refusal shows on the target and the pointer says no drop (`dropEffect` "none"), so the drop
 * never reaches the server.
 */
export const useDropTarget = (parentId: string | null, allows: (dragged: FileNode[]) => boolean) => {
  const drag = useDragMove();
  const [state, setState] = useState<DropState | null>(null);
  const dragged = drag?.dragged ?? null;
  useEffect(() => {
    if (!dragged) setState(null);
  }, [dragged]);
  // A row being dragged is no target, neither taken nor refused.
  if (!drag || !dragged || dragged.some((node) => node.id === parentId)) return {};
  const over = (event: DragEvent) => {
    const allowed = allows(dragged);
    if (allowed) event.preventDefault();
    event.dataTransfer.dropEffect = allowed ? "move" : "none";
    setState(allowed ? "ready" : "refused");
  };
  return {
    "data-drop": state ?? undefined,
    // Taken on entering, refused or not: otherwise the browser sends the drag on to the page
    // (HTML, drag-and-drop processing model) and the refusal would never show here.
    onDragEnter: (event: DragEvent) => {
      event.preventDefault();
      over(event);
    },
    onDragOver: over,
    onDragLeave: (event: DragEvent) => {
      // Chrome gives a drag's leave no `relatedTarget`: going on to a cell of the same row is
      // told apart by where the pointer is.
      const box = event.currentTarget.getBoundingClientRect();
      const inside =
        event.clientX > box.left &&
        event.clientX < box.right &&
        event.clientY > box.top &&
        event.clientY < box.bottom;
      if (!inside) setState(null);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setState(null);
      if (allows(dragged)) drag.drop(dragged, parentId);
      drag.end();
    },
  };
};

/** The look of a drop target: a frame where the rows would go, dashed red where they may not. */
export const DROP_LOOK =
  "data-[drop=ready]:bg-[var(--docx-muted)] data-[drop=ready]:outline-2 data-[drop=ready]:-outline-offset-2 data-[drop=ready]:outline-[var(--docx)] " +
  "data-[drop=refused]:cursor-not-allowed data-[drop=refused]:outline-2 data-[drop=refused]:-outline-offset-2 data-[drop=refused]:outline-dashed data-[drop=refused]:outline-red-600 dark:data-[drop=refused]:outline-red-400";
