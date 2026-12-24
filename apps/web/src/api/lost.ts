import { isApiFailure } from "./client";

/**
 * Ob niemand sagt, was aus der Anfrage wurde: Die Verbindung riss ab, oder statt des Servers antwortete ein
 * Proxy, der ihn nicht mehr erreicht oder nicht länger wartet (502 bis 504, 524). Was der Server selbst
 * ablehnt, trägt einen `code`.
 */
export const isLost = (error: Error): boolean =>
  !isApiFailure(error) || (error.status > 500 && error.error.code === undefined);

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
