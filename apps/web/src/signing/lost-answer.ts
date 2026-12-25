import { useState } from "react";
import { isLost, messageOf } from "../api/client";
import { sentOnline } from "../api/lost";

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
      onMutate: sentOnline,
      onError: (error: Error, _sent: unknown, online: boolean | undefined) => {
        if (online && isLost(error)) setUnsure(true);
      },
    },
    /** `say` nennt den Grund, wenn der Server geantwortet hat oder sicher nichts hinausging. */
    messageFor: (error: Error, say: (error: Error) => string = messageOf): string =>
      unsure && isLost(error) ? lost() : say(error),
  };
};
