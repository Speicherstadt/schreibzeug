import { forOutsider } from "./saved-log";
import type { Outgoing, Session } from "./session";

/**
 * Sendet einer Verbindung, was sie von einer Nachricht aus dem Schritt von `from` bekommt: was andere
 * auslösen, ganz nur, wer in der Sitzung ist (saved-log.ts `forOutsider`). Eine abgewiesene Engine
 * lässt ihren Socket offen, übernimmt aber nichts mehr (docscoapi.js `_onDrop`): Zählte ihr Editor
 * fremde Änderungen mit, speicherte er seine alte Kopie als eine, die sie hält.
 */
export const telling = (session: Session | undefined, from: string) => {
  const joined = new Set(session?.participants.map(({ connectionId }) => connectionId));
  return ({ to, message }: Outgoing, id: string, send: (message: Record<string, unknown>) => void): void => {
    if (to === "self" ? id !== from : to === "others" && id === from) return;
    const heard = to === "self" || joined.has(id) ? message : forOutsider(message);
    if (heard) send(heard);
  };
};
