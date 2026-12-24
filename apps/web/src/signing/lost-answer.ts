import { useState } from "react";
import { isApiFailure, messageOf } from "../api/client";

/**
 * Ob niemand sagt, was aus der Anfrage wurde: Die Verbindung riss ab, oder statt des Servers antwortete ein
 * Proxy, der ihn nicht mehr erreicht oder nicht länger wartet (502 bis 504, 524). Was der Server selbst
 * ablehnt, trägt einen `code`.
 */
const isLost = (error: Error): boolean =>
  !isApiFailure(error) || (error.status > 500 && error.error.code === undefined);

/**
 * Für das Unterschreiben und Ablehnen über einen Link: Ging die Anfrage hinaus und kam keine Antwort, kann
 * der Server sie trotzdem ausgeführt haben. Das sagt dann `lost`, auch noch, wenn ein weiterer Versuch
 * scheitert. War der Browser schon beim Senden offline, ging nichts hinaus, und es bleibt bei der einfachen
 * Meldung.
 */
export const useLostAnswer = (lost: () => string) => {
  const [unsure, setUnsure] = useState(false);
  return {
    /** Gehört in die Optionen der Mutation. */
    sending: {
      // Ohne Netz gleich scheitern: Sonst wartet die Mutation, der Dialog bleibt gesperrt, und gesendet würde
      // von selbst, sobald das Netz wieder da ist, auch nach „Abbrechen“ (TanStack Query, Network Mode).
      networkMode: "always" as const,
      onMutate: () => navigator.onLine,
      onError: (error: Error, _sent: unknown, online: boolean | undefined) => {
        if (online && isLost(error)) setUnsure(true);
      },
    },
    /** `say` nennt den Grund, wenn der Server geantwortet hat oder sicher nichts hinausging. */
    messageFor: (error: Error, say: (error: Error) => string = messageOf): string =>
      unsure && isLost(error) ? lost() : say(error),
  };
};
