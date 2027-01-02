import type { FileNode } from "@schreibzeug/files-api";
import { Link } from "@tanstack/react-router";
import type { DragEvent, KeyboardEvent, MouseEvent, ReactNode, SyntheticEvent } from "react";
import { useFiles } from "../api/context";
import { formatChanged, formatSize, isEditable, kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import type { ContextMenuProps } from "../ui/context-menu";
import { isBehindDialog, isTouchScreen } from "../ui/return-focus";
import { DROP_LOOK, useDragMove, useDropTarget } from "./drag-move";
import { FileBadge } from "./file-badge";
import { isRunning } from "./running";
import { SelectBox } from "./select-box";
import { canDrop } from "./selection";
import { useLongPress } from "./use-long-press";

/** Der Finger wählt mit langem Tippen aus; der Browser zöge sonst den Link. */
const linkDrag = () => (isTouchScreen() ? { draggable: false } : {});

const NodeName = ({ node, openable }: { node: FileNode; openable: boolean }) => {
  const { commands } = useFiles();
  const className = "truncate font-medium text-[var(--foreground)] no-underline hover:underline";
  if (!openable) return <span className="truncate font-medium">{node.name}</span>;
  if (node.kind === "folder") {
    return (
      <Link to="/folders/$folderId" params={{ folderId: node.id }} className={className} {...linkDrag()}>
        {node.name}
      </Link>
    );
  }
  if (isEditable(node)) {
    return (
      <Link to="/edit/$fileId" params={{ fileId: node.id }} className={className} {...linkDrag()}>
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

export type RowSelect = {
  checked: boolean;
  onCheck: (checked: boolean, shift: boolean) => void;
  /** Was mitkommt, wenn diese Zeile gezogen wird: die Auswahl, zu der sie gehört, sonst sie allein. */
  dragging: () => readonly FileNode[];
};

/** Öffnet das Menü der Zeile an einer Stelle des Fensters; `back` bekommt danach den Fokus. */
export type ShowMenu = (at: ContextMenuProps["at"], back: HTMLElement | null) => void;

/** Umschalt+F10 und die Menütaste öffnen das Menü dort, wo der Fokus ist. */
const isMenuKey = ({ key, shiftKey }: KeyboardEvent) => key === "ContextMenu" || (shiftKey && key === "F10");

/** Dialoge und Menüs einer Zeile liegen in ihr: Was darin geschieht, steigt bis zu ihr auf, gilt ihr aber nicht. */
const isOverlay = ({ target }: SyntheticEvent) =>
  isBehindDialog() || (target instanceof Element && target.closest('[role="menu"]') !== null);

const focusedIn = (row: HTMLElement): HTMLElement | null =>
  document.activeElement instanceof HTMLElement && row.contains(document.activeElement)
    ? document.activeElement
    : row.querySelector<HTMLElement>("a");

/** Ohne Einträge (ein fremder Ordner, der Papierkorb) hat die Zeile kein „…“; dann bleibt es beim Menü des Browsers. */
const hasMenu = (row: HTMLElement) => row.querySelector('[aria-haspopup="menu"]') !== null;

/** Rechtsklick und Menütaste. Ein Finger wählt aus; Android meldet langes Tippen auch als Rechtsklick. */
const menuHandlers = (showMenu: ShowMenu, isTouch: () => boolean, isSelectable: boolean) => ({
  onContextMenu: (event: MouseEvent<HTMLElement>) => {
    if (isOverlay(event)) return;
    if (isTouch()) {
      if (isSelectable) event.preventDefault();
      return;
    }
    if (!hasMenu(event.currentTarget)) return;
    event.preventDefault();
    showMenu({ x: event.clientX, y: event.clientY, byKeys: false }, focusedIn(event.currentTarget));
  },
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
    if (!isMenuKey(event) || isOverlay(event) || !hasMenu(event.currentTarget)) return;
    if (!(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    const { left, bottom } = event.target.getBoundingClientRect();
    showMenu({ x: left, y: bottom, byKeys: true }, event.target);
  },
});

/** Eigene Zeilen lassen sich ziehen, auf Touch-Geräten nicht. */
const useDraggable = (node: FileNode, select: RowSelect | null) => {
  const drag = useDragMove();
  if (!drag || !select || node.role !== "owner" || isTouchScreen()) return {};
  return {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      if (isOverlay(event)) {
        // Markierter Text im Dialog lässt sich ziehen, die Zeile dahinter nicht.
        if (event.target === event.currentTarget) event.preventDefault();
        return;
      }
      const nodes = select.dragging();
      if (isRunning(nodes)) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = "move";
      // Statt der Adresse des Links; Firefox zieht ohne Daten gar nicht.
      event.dataTransfer.clearData();
      event.dataTransfer.setData("text/plain", nodes.map(({ name }) => name).join("\n"));
      drag.start(nodes);
    },
    onDragEnd: drag.end,
  };
};

export type NodeRowProps<N extends FileNode> = {
  node: N;
  actions: (node: N) => ReactNode;
  detail: ((node: N) => ReactNode) | undefined;
  openable: boolean;
  select: RowSelect | null;
  showMenu: ShowMenu;
};

export const NodeRow = <N extends FileNode>({
  node,
  actions,
  detail,
  openable,
  select,
  showMenu,
}: NodeRowProps<N>) => {
  const press = useLongPress(
    select ? () => select.onCheck(!select.checked, false) : undefined,
    (event) =>
      isOverlay(event) || (event.target instanceof Element && event.target.closest("button, label") !== null),
  );
  const isDragged = useDragMove()?.dragged?.some(({ id }) => id === node.id);
  const drop = useDropTarget(node, () => canDrop(node));
  return (
    <tr
      data-node={node.name}
      data-id={node.id}
      className={`group border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--muted)]/60 ${DROP_LOOK} ${
        select ? "[-webkit-touch-callout:none] [@media(pointer:coarse)]:select-none" : ""
      } ${select?.checked ? "bg-[var(--muted)] hover:bg-[var(--muted)]" : ""} ${isDragged ? "opacity-60" : ""}`}
      {...press.handlers}
      {...menuHandlers(showMenu, press.isTouch, select !== null)}
      {...useDraggable(node, select)}
      {...(node.kind === "folder" ? drop : {})}
    >
      {select && (
        <td>
          <SelectBox
            label={m.selection_select({ name: node.name })}
            checked={select.checked}
            onChange={select.onCheck}
          />
        </td>
      )}
      <td className={`py-2 ${select ? "" : "pl-2"}`}>
        {/* Große Schrift am Handy: Neben Kästchen und Knöpfen bliebe dem Namen kaum Platz, darum steht er unter dem Zeichen. */}
        <span
          className={`flex min-w-0 items-center gap-3 ${select ? "@max-2xs:flex-col @max-2xs:items-start @max-2xs:gap-1" : ""}`}
        >
          <FileBadge kind={kindOf(node)} />
          <span className="flex max-w-full min-w-0 flex-col">
            <NodeName node={node} openable={openable} />
            {detail && (
              <span className="truncate text-xs text-[var(--muted-foreground)]">{detail(node)}</span>
            )}
          </span>
        </span>
      </td>
      <td className="hidden py-2 text-[var(--muted-foreground)] @xl:table-cell">
        {formatChanged(node.trashedAt ?? node.updatedAt)}
      </td>
      <td className="hidden py-2 text-right text-[var(--muted-foreground)] tabular-nums @2xl:table-cell">
        {node.kind === "folder" ? "–" : formatSize(node.size)}
      </td>
      <td className="py-2 pr-2">
        <span className="flex justify-end gap-1 opacity-100 @max-2xs:flex-col @max-2xs:items-end transition-opacity [@media(hover:hover)]:sm:opacity-0 [@media(hover:hover)]:sm:group-focus-within:opacity-100 [@media(hover:hover)]:sm:group-hover:opacity-100">
          {actions(node)}
        </span>
      </td>
    </tr>
  );
};
