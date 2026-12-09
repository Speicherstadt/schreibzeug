/** Ablehnungen, für die die Oberfläche eine eigene, übersetzte Meldung hat. */
export type RefusalCode = "linearized";

/** Erwartete Fehler sind Werte: ein falsches Passwort, eine Datei ohne Schlüssel, ein zu großes PDF. */
export type Signed<T> = { ok: true; value: T } | { ok: false; error: string; code?: RefusalCode };

/** Wird nur innerhalb des Pakets geworfen und an seinem Rand zum Wert (asResult). */
type Refusal = { refusal: string; code?: RefusalCode };

export function refuse(message: string, code?: RefusalCode): never {
  throw (code ? { refusal: message, code } : { refusal: message }) satisfies Refusal;
}

export const isRefusal = (error: unknown): error is Refusal =>
  typeof error === "object" && error !== null && "refusal" in error;

export const asResult = async <T>(run: () => T | Promise<T>): Promise<Signed<T>> => {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (isRefusal(error)) {
      return error.code
        ? { ok: false, error: error.refusal, code: error.code }
        : { ok: false, error: error.refusal };
    }
    throw error;
  }
};
