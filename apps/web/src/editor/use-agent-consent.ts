import { useCallback, useRef, useState } from "react";

/** Whether the person let an assistant work in this document, in this tab. */
export type Consent = "unasked" | "asking" | "allowed" | "stopped" | "declined";

/** Fragt die Person, ob ein Assistent im Dokument arbeiten darf; ihre Antwort gilt je Dokument und Tab. */
export const useAgentConsent = () => {
  const [consent, setConsent] = useState<Consent>("unasked");
  const consentRef = useRef<Consent>("unasked");
  /** Zählt die Entscheidungen: Was vor „Anhalten“ oder währenddessen kam, läuft auch nach „Wieder zulassen“ nicht. */
  const decisions = useRef(0);
  /** Die wievielte Rückfrage gerade gestellt ist, und welche davon zu sehen ist. */
  const asked = useRef(0);
  const [question, setQuestion] = useState(0);
  const waiting = useRef(new Set<() => void>());

  const decide = useCallback((next: Consent) => {
    consentRef.current = next;
    decisions.current += 1;
    setConsent(next);
    if (next === "asking") {
      asked.current += 1;
      setQuestion(asked.current);
    }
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

  /**
   * Die Antwort der Person gilt nur der Rückfrage, die sie sieht. Klickt sie, während der Server gerade
   * zurücknimmt, oder meldet der Browser das Schließen erst danach (HTML, `close` am `<dialog>`), kann
   * schon keine oder eine neue gestellt sein; die ist damit nicht beantwortet.
   */
  const answer = (choice: "allowed" | "declined") => {
    if (consentRef.current === "asking" && question === asked.current) decide(choice);
  };

  return { consent, consentRef, decisions, question, decide, answer, answered };
};
