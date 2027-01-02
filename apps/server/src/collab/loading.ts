/** Die Verbindungen, deren Engine noch lädt: Sie hat sich noch nicht angemeldet (`auth`). */

/**
 * Wie lange eine Verbindung höchstens als ladend gilt. Der Editor gibt das Öffnen nach 60 s auf (editor-core document.ts
 * `timeoutMs`), seine Verbindung bleibt aber bestehen: Ohne Grenze hielte sie jede Version von außen auf, bis der Tab
 * schließt.
 */
export const LOADING_LIMIT_MS = 75_000;

export const createLoading = (now: () => number) => {
  const since = new Map<string, number>();
  return {
    start: (connectionId: string): void => void since.set(connectionId, now()),
    stop: (connectionId: string): void => void since.delete(connectionId),
    has: (connectionId: string): boolean => {
      const start = since.get(connectionId);
      return start !== undefined && now() - start < LOADING_LIMIT_MS;
    },
  };
};

export type Loading = ReturnType<typeof createLoading>;
