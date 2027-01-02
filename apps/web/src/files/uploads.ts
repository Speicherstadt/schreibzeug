import { createStore } from "@schreibzeug/editor-core";
import { useSyncExternalStore } from "react";

/** Eine Datei, die noch hochlädt oder darauf wartet. */
type Upload = { userId: string; folderId: string | null };

/** Was gerade hochlädt, für die ganze App und nicht in der Seite des Ordners: Es läuft weiter, wenn jemand sie verlässt. */
const uploads = createStore<readonly Upload[]>([]);

/** Meldet so viele Dateien an; das Ergebnis meldet je Aufruf eine davon ab, gelungen oder nicht. */
export const startUploads = (upload: Upload, count: number): (() => void) => {
  const waiting = Array.from({ length: count }, () => ({ ...upload }));
  uploads.set((all) => [...all, ...waiting]);
  return () => {
    const done = waiting.shift();
    uploads.set((all) => all.filter((each) => each !== done));
  };
};

/** Wie viele Dateien dieser Person in diesem Ordner noch fehlen. */
export const useUploadsIn = (userId: string, folderId: string | null): number =>
  useSyncExternalStore(
    uploads.subscribe,
    () => uploads.get().filter((each) => each.userId === userId && each.folderId === folderId).length,
  );

export const useIsUploading = (): boolean =>
  useSyncExternalStore(uploads.subscribe, () => uploads.get().length > 0);
