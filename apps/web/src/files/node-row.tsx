import type { FileNode } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, useRef } from "react";
import { useFiles } from "../api/context";
import { formatChanged, formatSize, isEditable, kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import { DROP_LOOK, useDropTarget } from "./drag-move";
import { FileBadge } from "./file-badge";
import { SelectBox } from "./select-box";
import { canDrop } from "./selection";

const NodeName = ({ node, openable }: { node: FileNode; openable: boolean }) => {
  const { commands } = useFiles();
  const className = "truncate font-medium text-[var(--foreground)] no-underline hover:underline";
  if (!openable) return <span className="truncate font-medium">{node.name}</span>;
  if (node.kind === "folder") {
    return (
      <Link to="/folders/$folderId" params={{ folderId: node.id }} className={className}>
        {node.name}
      </Link>
    );
  }
  if (isEditable(node)) {
    return (
      <Link to="/edit/$fileId" params={{ fileId: node.id }} className={className}>
        {node.name}
      </Link>
    );
  }
  return (
    <a href={commands.contentUrl(node.id)} download={node.name} className={className}>
      {node.name}
    </a>
  );
};

const LONG_PRESS_MS = 500;

/**
 * A long press with a finger: on a phone it selects the row (there is no dragging there), and the
 * click that follows it opens nothing.
 */
const useLongPress = (onPress: (() => void) | undefined) => {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const from = useRef({ x: 0, y: 0 });
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  if (!onPress) return {};
  return {
    onPointerDown: (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      pressed.current = false;
      from.current = { x: event.clientX, y: event.clientY };
      stop();
      timer.current = setTimeout(() => {
        pressed.current = true;
        onPress();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (event: PointerEvent) => {
      // A finger that scrolls does not select.
      if (Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y) > 10) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onClickCapture: (event: MouseEvent) => {
      if (!pressed.current) return;
      pressed.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
};

/** Whether the pointer is a mouse or a pen: on a touch screen rows are not dragged. */
const finePointer = () => window.matchMedia("(pointer: fine)").matches;

/** Where the focus goes back to when the row's menu closes: where it was in the row, or its first control. */
const focusIn = (row: HTMLElement): HTMLElement | null =>
  document.activeElement instanceof HTMLElement && row.contains(document.activeElement)
    ? document.activeElement
    : row.querySelector<HTMLElement>("a, input, button");

/** Keys that open a row's menu where the focus is (WAI-ARIA APG: Shift+F10 and the menu key). */
const isMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");

export type RowSelect = {
  checked: boolean;
  onCheck: (checked: boolean, shift: boolean) => void;
  onLongPress: () => void;
  /** The rows that go along when this one is dragged: the selection, or this one alone. */
  dragging: () => FileNode[];
  onDragStart: (nodes: FileNode[]) => void;
  onDragEnd: () => void;
};

export type NodeRowProps<N extends FileNode> = {
  node: N;
  actions: (node: N) => ReactNode;
  detail: ((node: N) => ReactNode) | undefined;
  openable: boolean;
  select: RowSelect | null;
  /** Opens the row's menu at a point of the window; null where rows have no menu (the trash). */
  onMenu: ((x: number, y: number, back: HTMLElement | null) => void) | null;
};

export const NodeRow = <N extends FileNode>({
  node,
  actions,
  detail,
  openable,
  select,
  onMenu,
}: NodeRowProps<N>) => {
  const pointer = useRef<string>("mouse");
  const press = useLongPress(select ? select.onLongPress : undefined);
  const drop = useDropTarget(node.id, (dragged) => canDrop(node, dragged));
  const draggable = Boolean(select) && node.role === "owner" && finePointer();
  return (
    <tr
      data-node={node.name}
      data-id={node.id}
      draggable={draggable || undefined}
      className={`group border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--muted)]/60 [-webkit-touch-callout:none] ${
        select?.checked ? "bg-[var(--muted)]/60" : ""
      } ${DROP_LOOK}`}
      {...press}
      {...(node.kind === "folder" ? drop : {})}
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
        press.onPointerDown?.(event);
      }}
      onContextMenu={(event) => {
        if (!onMenu) return;
        event.preventDefault();
        // A long press with a finger selects (useLongPress); the menu "…" is there for the finger.
        if (pointer.current === "touch") return;
        onMenu(event.clientX, event.clientY, focusIn(event.currentTarget));
      }}
      onKeyDown={(event) => {
        if (!onMenu || !isMenuKey(event)) return;
        event.preventDefault();
        const box = (event.target as HTMLElement).getBoundingClientRect();
        onMenu(box.left, box.bottom, event.target as HTMLElement);
      }}
      onDragStart={
        draggable && select
          ? (event) => {
              const nodes = select.dragging();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", nodes.map((each) => each.name).join("\n"));
              select.onDragStart(nodes);
            }
          : undefined
      }
      onDragEnd={select?.onDragEnd}
    >
      {select && (
        <td className="w-10 py-2 pl-1 max-sm:w-12">
          <SelectBox
            label={m.selection_select({ name: node.name })}
            checked={select.checked}
            onChange={select.onCheck}
          />
        </td>
      )}
      <td className={`py-2 ${select ? "" : "pl-2"}`}>
        <span className="flex min-w-0 items-center gap-3">
          <FileBadge kind={kindOf(node)} />
          <span className="flex min-w-0 flex-col">
            <NodeName node={node} openable={openable} />
            {detail && (
              <span className="truncate text-xs text-[var(--muted-foreground)]">{detail(node)}</span>
            )}
          </span>
        </span>
      </td>
      <td className="hidden py-2 text-[var(--muted-foreground)] sm:table-cell">
        {formatChanged(node.trashedAt ?? node.updatedAt)}
      </td>
      <td className="hidden py-2 text-right text-[var(--muted-foreground)] tabular-nums sm:table-cell">
        {node.kind === "folder" ? "–" : formatSize(node.size)}
      </td>
      <td className="py-2 pr-2">
        <span className="flex justify-end gap-1 opacity-100 transition-opacity [@media(hover:hover)]:sm:opacity-0 [@media(hover:hover)]:sm:group-focus-within:opacity-100 [@media(hover:hover)]:sm:group-hover:opacity-100">
          {actions(node)}
        </span>
      </td>
    </tr>
  );
};
