import { createStore } from "@schreibzeug/editor-core";
import { useSyncExternalStore } from "react";

/** Ein Hochladen: von wem, wohin, wie viele Dateien noch fehlen, und wie man es abbricht. */
type Run = { userId: string; folderId: string | null; left: number; abort: AbortController };

/**
 * Was gerade hochlädt, für die ganze App und nicht in der Seite des Ordners (wie running.ts): Es läuft weiter, wenn
 * jemand sie verlässt, und die Zahl steht wieder da, wenn er zurückkommt.
 */
const runs = createStore<readonly Run[]>([]);

/** `finishOne` zählt eine Datei ab, gelungen oder nicht; `end` erst, wenn auch gemeldet ist, was scheiterte. */
export const startUploads = (userId: string, folderId: string | null, count: number) => {
  const abort = new AbortController();
  const change = (next: (run: Run) => Run[]) =>
    runs.set((all) => all.flatMap((run) => (run.abort === abort ? next(run) : [run])));
  runs.set((all) => [...all, { userId, folderId, left: count, abort }]);
  return {
    signal: abort.signal,
    finishOne: () => change((run) => [{ ...run, left: run.left - 1 }]),
    end: () => change(() => []),
  };
};

/** Bricht alles ab: Die Person geht, obwohl noch etwas fehlt. */
export const abortUploads = (): void => {
  const all = runs.get();
  runs.set(() => []);
  for (const { abort } of all) abort.abort();
};

/** Wie viele Dateien dieser Person in diesem Ordner noch fehlen. */
export const useUploadsIn = (userId: string, folderId: string | null): number =>
  useSyncExternalStore(runs.subscribe, () =>
    runs
      .get()
      .filter((run) => run.userId === userId && run.folderId === folderId)
      .reduce((sum, { left }) => sum + left, 0),
  );

export const isUploading = (): boolean => runs.get().length > 0;
export const useIsUploading = (): boolean => useSyncExternalStore(runs.subscribe, isUploading);
