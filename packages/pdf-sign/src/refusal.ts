/** Erwartete Fehler sind Werte: ein falsches Passwort, eine Datei ohne Schlüssel, ein zu großes PDF. */
export type Signed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Wird nur innerhalb des Pakets geworfen und an seinem Rand zum Wert (asResult). */
type Refusal = { refusal: string };

export function refuse(message: string): never {
  throw { refusal: message } satisfies Refusal;
}

export const isRefusal = (error: unknown): error is Refusal =>
  typeof error === "object" && error !== null && "refusal" in error;

export const asResult = async <T>(run: () => T | Promise<T>): Promise<Signed<T>> => {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (isRefusal(error)) return { ok: false, error: error.refusal };
    throw error;
  }
};
