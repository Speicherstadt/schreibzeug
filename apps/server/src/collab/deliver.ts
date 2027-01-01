import type { Send } from "./hub";
import { forOutsider } from "./saved-log";
import type { Outgoing, Session } from "./session";

/**
 * Sendet jeder Verbindung zur Datei, was sie aus einem Schritt von `from` bekommt: was andere
 * auslösen, ganz nur, wer in der Sitzung ist (saved-log.ts `forOutsider`). Eine abgewiesene Engine
 * lässt ihren Socket offen, übernimmt aber nichts mehr (docscoapi.js `_onDrop`): Zählte ihr Editor
 * fremde Änderungen mit, speicherte er seine alte Kopie als eine, die sie hält.
 */
export const deliver = (
  { participants, overdue }: Session,
  from: string,
  out: Outgoing[],
  members: Array<[string, { send: Send }]>,
): void => {
  const joined = new Set(participants.map(({ connectionId }) => connectionId));
  for (const { connectionId } of overdue) joined.delete(connectionId); // joining.ts `Overdue`
  const tell = (next: Outgoing, id: string, send: Send): void => {
    const { to, message } = next;
    if (to === "one" ? id !== next.id : to === "self" ? id !== from : to === "others" && id === from) return;
    const heard = id === from || joined.has(id) || to === "one" ? message : forOutsider(message);
    if (heard) send(heard);
  };
  for (const next of out) for (const [id, { send }] of members) tell(next, id, send);
};
