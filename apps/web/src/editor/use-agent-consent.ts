import { useCallback, useRef, useState } from "react";

/** Whether the person let an assistant work in this document, in this tab. */
export type Consent = "unasked" | "asking" | "allowed" | "stopped" | "declined";

/** Fragt die Person einmal je Dokument und Tab, ob ein Assistent darin arbeiten darf. */
export const useAgentConsent = () => {
  const [consent, setConsent] = useState<Consent>("unasked");
  const consentRef = useRef<Consent>("unasked");
  const waiting = useRef(new Set<() => void>());

  const decide = useCallback((next: Consent) => {
    consentRef.current = next;
    setConsent(next);
    if (next === "allowed" || next === "declined") {
      for (const goOn of waiting.current) goOn();
      waiting.current.clear();
    }
  }, []);

  /**
   * Fragt die Person beim ersten Mal und wartet auf ihre Antwort, die dann in `consentRef` steht. Wird
   * der letzte Auftrag zurückgenommen, der darauf wartet, gibt es nichts mehr zu erlauben, und die
   * Frage verschwindet.
   */
  const answered = useCallback(
    async (withdrawal: AbortSignal): Promise<void> => {
      if (consentRef.current === "unasked") decide("asking");
      if (consentRef.current !== "asking") return;
      await new Promise<void>((resolve) => {
        waiting.current.add(resolve);
        withdrawal.addEventListener("abort", () => {
          resolve();
          if (waiting.current.delete(resolve) && waiting.current.size === 0) decide("unasked");
        });
      });
    },
    [decide],
  );

  return { consent, consentRef, decide, answered };
};
