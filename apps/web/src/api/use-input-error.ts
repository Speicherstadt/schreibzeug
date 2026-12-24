import { useState } from "react";
import type { InputError } from "./input-error";

/** `attempt` als `key` der Meldung: Scheitert es noch einmal genauso, steht ein neues Element da. */
type ShownError = InputError & { attempt: number };

/**
 * Der Fehler eines Dialogs mit einem Eingabefeld. Die alte Meldung bleibt stehen, bis die nächste sie ersetzt:
 * Dieselbe unverändert sagte ein Screenreader nicht noch einmal an, und nähme man sie vor dem Senden weg,
 * spränge der Dialog.
 */
export const useInputError = () => {
  const [error, setError] = useState<ShownError | null>(null);
  return {
    error,
    fail: (next: InputError) => setError((last) => ({ ...next, attempt: (last?.attempt ?? 0) + 1 })),
    clear: () => setError(null),
  };
};
