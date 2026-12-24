import { useState } from "react";
import { isApiFailure, messageOf } from "../api/client";

/**
 * Ob niemand sagt, was aus der Anfrage wurde: Die Verbindung riss ab, oder statt des Servers antwortete ein
 * Proxy, der ihn nicht mehr erreicht oder nicht länger wartet (502 bis 504, 524). Was der Server selbst
 * ablehnt, trägt einen `code`.
 */
export const isLost = (error: Error): boolean =>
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
      onMutate: () => navigator.onLine,
      onError: (error: Error, _sent: unknown, online: boolean | undefined) => {
        if (online && isLost(error)) setUnsure(true);
      },
    },
    messageFor: (error: Error): string => (unsure && isLost(error) ? lost() : messageOf(error)),
  };
};
