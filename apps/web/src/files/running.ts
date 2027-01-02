import { createStore } from "@schreibzeug/editor-core";
import type { FileNode } from "@schreibzeug/files-api";
import { useSyncExternalStore } from "react";

type Nodes = readonly Pick<FileNode, "id">[];
/** Eine Aktion mit mehreren Einträgen: mit welchen, und wie viele davon fertig sind, gelungen oder nicht. */
type Run = { ids: ReadonlySet<string>; done: number };

/**
 * Was gerade läuft, für alle Listen und nicht in einer: Wer die Auswahl aufhebt oder den Ordner verlässt und
 * zurückkommt, findet dieselben Einträge noch gesperrt.
 */
const runs = createStore<readonly Run[]>([]);

const runWith = (all: readonly Run[], nodes: Nodes) =>
  all.find(({ ids }) => nodes.some(({ id }) => ids.has(id)));

export const isRunning = (nodes: Nodes): boolean => runWith(runs.get(), nodes) !== undefined;

/** Was mit mindestens einem von `nodes` gerade läuft. */
export const useRunning = (nodes: Nodes): Run | undefined =>
  runWith(useSyncExternalStore(runs.subscribe, runs.get), nodes);

/** Führt `action` aus, außer mit einem der Einträge läuft schon etwas; sie meldet, wie viele fertig sind. */
export const runAlone = async (
  nodes: Nodes,
  action: (onStep: (done: number) => void) => Promise<void>,
): Promise<void> => {
  if (isRunning(nodes)) return;
  const ids = new Set(nodes.map(({ id }) => id));
  const others = (all: readonly Run[]) => all.filter((run) => run.ids !== ids);
  const step = (done: number) => runs.set((all) => [...others(all), { ids, done }]);
  step(0);
  try {
    await action(step);
  } finally {
    runs.set(others);
  }
};
