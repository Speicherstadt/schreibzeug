import type { FileNode } from "@schreibzeug/files-api";

/** Die Ids der ausgewählten Zeilen einer Liste (node-table.tsx). */
export type Selection = ReadonlySet<string>;

/**
 * Setzt das Kästchen `id` auf `checked`. Mit `anchor`, dem Kästchen davor (Umschalt-Klick), auch alle dazwischen, in der
 * Reihenfolge auf dem Schirm; ist es nicht mehr in der Liste, nur dieses eine.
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
  const range = new Set(from < 0 ? [id] : order.slice(Math.min(from, to), Math.max(from, to) + 1));
  return checked
    ? new Set([...selection, ...range])
    : new Set([...selection].filter((each) => !range.has(each)));
};

/** „Alle auswählen“: alle Zeilen, oder keine, wenn schon alle gewählt sind. */
export const everyOrNone = (order: readonly string[], selection: Selection): Selection =>
  order.every((id) => selection.has(id)) ? new Set() : new Set(order);

export type Failed<N> = { node: N; error: unknown };
export type Outcome<N> = { done: N[]; failed: Failed<N>[] };

/**
 * Führt `action` für einen Eintrag nach dem anderen aus: Der Server nimmt je Eintrag eine Anfrage und prüft die
 * Rechte jedes einzelnen (files/access.ts). Ein Fehler hält die übrigen nicht auf.
 */
export const eachOf = async <N>(
  nodes: readonly N[],
  action: (node: N) => Promise<unknown>,
  onStep?: (done: number) => void,
): Promise<Outcome<N>> => {
  const outcome: Outcome<N> = { done: [], failed: [] };
  for (const node of nodes) {
    try {
      await action(node);
      outcome.done.push(node);
    } catch (error) {
      outcome.failed.push({ node, error });
    }
    onStep?.(outcome.done.length + outcome.failed.length);
  }
  return outcome;
};

/** Die Namen je Grund, damit derselbe Grund nicht bei jedem Eintrag wieder steht. */
export const byReason = (failures: readonly { name: string; reason: string }[]) =>
  [...new Set(failures.map(({ reason }) => reason))].map((reason) => ({
    reason,
    names: failures.filter((each) => each.reason === reason).map(({ name }) => name),
  }));

/**
 * Ob sich eigene Zeilen in `target` verschieben lassen: in einen eigenen Ordner. Verschieben darf nur die
 * Eigentümerin, und nur in einen Ordner derselben Person (files/repository.ts updateNode); was gezogen wird, ist selbst kein
 * Ziel (drag-move.tsx).
 */
export const canDrop = ({ kind, role }: FileNode): boolean => kind === "folder" && role === "owner";
