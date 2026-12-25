import { isLost } from "./client";

/** Als `onMutate`: ob beim Senden Netz da war, die Anfrage also hinausgegangen sein kann. */
export const sentOnline = (): boolean => navigator.onLine;

/**
 * Ob eine gescheiterte Mutation mit `onMutate: sentOnline` trotzdem gewirkt haben kann. „Nicht entfernt“ oder „nicht
 * geändert“ wäre dann eine Behauptung, die niemand geprüft hat.
 */
export const mayHaveWorked = ({
  error,
  context,
}: {
  error: Error | null;
  context: boolean | undefined;
}): boolean => error !== null && context === true && isLost(error);

const lost = new WeakSet<Error>();

/** Als `onError`, wo der Fehler danach ohne seine Mutation weitergeht (useFileMutation). */
export const rememberLost = (error: Error, sent: boolean | undefined): void => {
  if (mayHaveWorked({ error, context: sent })) lost.add(error);
};

/** `mayHaveWorked` für einen Fehler, den `rememberLost` gesehen hat. */
export const wasLost = (error: unknown): boolean => error instanceof Error && lost.has(error);
