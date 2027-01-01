/**
 * Was ein Fehler sagt. Ohne `instanceof`: Fehler der Engine stammen aus ihrem Frame und sind dort ein
 * anderes `Error`; `String(error)` setzte ihnen „Error: “ voran.
 */
export const reasonOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error);
