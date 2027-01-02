import { createStore } from "@schreibzeug/editor-core";
import { useMemo, useSyncExternalStore } from "react";

/** Wer wohin hochlädt. */
type Target = { userId: string; folderId: string | null };
/** `id`: Scheitert dieselbe Datei noch einmal, ist die Zeile neu, und ein Screenreader sagt sie wieder an. */
export type UploadFailure = { id: number; name: string; reason: string };

/** Ein Eintrag je Datei, die noch hochlädt oder darauf wartet; `failed` zählt alle, die je scheiterten. */
type Uploads = {
  running: readonly Target[];
  failures: readonly (Target & UploadFailure)[];
  failed: number;
};

/**
 * Was gerade hochlädt und was im Ordner als gescheitert dasteht, für die ganze App und nicht in der Seite des
 * Ordners: Es läuft weiter, wenn jemand sie verlässt, und steht wieder da, wenn er zurückkommt.
 */
const uploads = createStore<Uploads>({ running: [], failures: [], failed: 0 });

const isSame = (one: Target, other: Target) => one.userId === other.userId && one.folderId === other.folderId;

/** Meldet so viele Dateien an; das Ergebnis meldet je Aufruf eine davon ab, gelungen oder gescheitert. */
export const startUploads = (target: Target, count: number): ((hasFailed?: boolean) => void) => {
  const waiting = Array.from({ length: count }, () => ({ ...target }));
  uploads.set((all) => ({ ...all, running: [...all.running, ...waiting] }));
  return (hasFailed = false) => {
    const done = waiting.shift();
    uploads.set((all) => ({
      ...all,
      running: all.running.filter((each) => each !== done),
      failed: all.failed + (hasFailed ? 1 : 0),
    }));
  };
};

const without = (all: Uploads, target: Target, name?: string) =>
  all.failures.filter((each) => !isSame(each, target) || (name !== undefined && each.name !== name));

/** Woran `name` zuletzt scheiterte; ersetzt, was zu dieser Datei schon dasteht. */
export const keepUploadFailure = (target: Target, name: string, reason: string): void =>
  uploads.set((all) => {
    const id = Math.max(0, ...all.failures.map((each) => each.id)) + 1;
    return { ...all, failures: [...without(all, target, name), { ...target, id, name, reason }] };
  });

/** Ohne `name` alle dieses Ordners. */
export const dropUploadFailures = (target: Target, name?: string): void =>
  uploads.set((all) => ({ ...all, failures: without(all, target, name) }));

const useUploads = () => useSyncExternalStore(uploads.subscribe, uploads.get);

/** Wie viele Dateien dieser Person in diesem Ordner noch fehlen, und welche scheiterten. */
export const useUploadsIn = (userId: string, folderId: string | null) => {
  const { running, failures } = useUploads();
  return useMemo(() => {
    const here = (each: Target) => isSame(each, { userId, folderId });
    return { running: running.filter(here).length, failures: failures.filter(here) };
  }, [running, failures, userId, folderId]);
};

export const isUploading = (): boolean => uploads.get().running.length > 0;
export const useIsUploading = (): boolean => useSyncExternalStore(uploads.subscribe, isUploading);
/** Wie viele in diesem Fenster je scheiterten: Steigt es, gibt es etwas zu lesen. */
export const failedUploads = (): number => uploads.get().failed;
