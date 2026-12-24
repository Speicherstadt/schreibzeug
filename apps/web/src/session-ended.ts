import { isApiFailure } from "./api/client";

/** Ob der Server eine Anfrage abgelehnt hat, weil es keine Sitzung (mehr) gibt. */
export const isSignedOut = (error: unknown): boolean => isApiFailure(error) && error.status === 401;

/** So oft wiederholt TanStack Query eine gescheiterte Abfrage von sich aus (query-core retryer.ts). */
const RETRIES = 3;

/**
 * Ob eine gescheiterte Abfrage noch einmal läuft: wie von TanStack Query vorgegeben, nur ohne Sitzung
 * nicht. Ohne Anmeldung bekäme jede Wiederholung dieselbe Antwort, und die Anmeldung käme erst nach der
 * letzten, sieben Sekunden später (#355).
 */
export const retryQuery = (failures: number, error: unknown): boolean =>
  !isSignedOut(error) && failures < RETRIES;
