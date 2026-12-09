import type { FileNode } from "@schreibzeug/files-api";
import { messageOf } from "../api/client";

/** The ids of the selected rows of a list (node-table.tsx). */
export type Selection = ReadonlySet<string>;

export const toggled = (selection: Selection, id: string): Selection => {
  const next = new Set(selection);
  if (!next.delete(id)) next.add(id);
  return next;
};

/**
 * A click with Shift: every row from the box clicked last (`anchor`) to this one, in the order on
 * the screen, gets the state of this box. Without such a box, only this one changes.
 */
export const ranged = (
  order: readonly string[],
  anchor: string | null,
  id: string,
  selection: Selection,
  checked: boolean,
): Selection => {
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(id);
  const range = from < 0 ? [id] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
  const next = new Set(selection);
  for (const each of range) {
    if (checked) next.add(each);
    else next.delete(each);
  }
  return next;
};

/** "Select all": every row, or none once every row is selected. */
export const everyOrNone = (order: readonly string[], selection: Selection): Selection =>
  order.every((id) => selection.has(id)) ? new Set() : new Set(order);

/** Only what is still in the list; the same set when nothing went, so React sees no change. */
export const kept = (selection: Selection, order: readonly string[]): Selection => {
  const present = new Set(order);
  return [...selection].every((id) => present.has(id))
    ? selection
    : new Set([...selection].filter((id) => present.has(id)));
};

export type Outcome<N> = { done: N[]; failed: { node: N; reason: string }[] };

/**
 * Runs `action` on one node after the other, as the server takes one request per node and checks
 * the rights of each (files/access.ts); a failure does not stop the rest and keeps its reason.
 */
export const eachOf = async <N>(nodes: readonly N[], action: (node: N) => Promise<unknown>) => {
  const outcome: Outcome<N> = { done: [], failed: [] };
  for (const node of nodes) {
    try {
      await action(node);
      outcome.done.push(node);
    } catch (error) {
      outcome.failed.push({ node, reason: messageOf(error) });
    }
  }
  return outcome;
};

/**
 * Whether dragged rows may go into `target`: a folder that is not one of them, of the user's own,
 * since only the owner moves a node and only into a folder of the same owner (files/repository.ts
 * updateNode); rows one may drag are the user's own.
 */
export const canDrop = (target: FileNode, dragged: readonly FileNode[]): boolean =>
  target.kind === "folder" && target.role === "owner" && !dragged.some((node) => node.id === target.id);
