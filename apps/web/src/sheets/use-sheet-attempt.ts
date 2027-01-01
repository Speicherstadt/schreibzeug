import type { SheetOutcome } from "@schreibzeug/editor-core";
import { useEffect, useState } from "react";
import { useInputError } from "../api/use-input-error";

/** Warum es nicht ging, je Ausgang. */
export type SheetErrors = Record<Exclude<SheetOutcome, "done">, () => string>;

/**
 * Der Versuch eines Dialogs, etwas an den Blättern zu ändern. Zu zweit wartet er manchmal einige Sekunden; wer den
 * Dialog schließt oder die Eingabe ändert (`reset`), wartet nicht länger, und danach geschieht auch nichts mehr.
 */
export const useSheetAttempt = (errors: SheetErrors, onDone: () => void) => {
  const { error, fail, clear } = useInputError();
  const [waiting, setWaiting] = useState<AbortController | null>(null);
  useEffect(() => () => waiting?.abort(), [waiting]);
  return {
    error,
    isWaiting: waiting !== null,
    attempt: async (command: (signal: AbortSignal) => Promise<SheetOutcome>) => {
      const current = new AbortController();
      setWaiting(current);
      const outcome = await command(current.signal);
      if (current.signal.aborted) return;
      setWaiting(null);
      if (outcome === "done") onDone();
      else fail({ message: errors[outcome](), input: outcome === "invalid" });
    },
    reset: () => {
      clear();
      setWaiting(null);
    },
  };
};
