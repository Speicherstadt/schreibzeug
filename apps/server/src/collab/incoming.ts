/** Was der Hub an den Nachrichten einer Verbindung ändert oder verwirft, bevor session.ts sie sieht. */
import type { Incoming, Session } from "./session";

/**
 * sdkjs announces its user in `auth` (docscoapi.js getAuthCommand). The relay replaces id and name
 * with the signed-in user's, so nobody can edit under someone else's name, and sets the mode from
 * the user's role, so someone who may only look joins as a viewer whatever the client says.
 * Mehr als Kennung und Namen liest niemand (session.ts readUser), also bleibt nichts von dem, was die Engine nennt.
 */
export const withUser = (
  data: Incoming,
  connection: { user: { id: string; name: string }; viewer: boolean },
): Incoming =>
  data.type === "auth"
    ? {
        ...data,
        user: { id: connection.user.id, username: connection.user.name },
        ...(connection.viewer ? { mode: "view" } : {}),
      }
    : data;

/**
 * What a viewer may not send. DocsCoServer refuses getLock, saveChanges and isSaveLock from a
 * viewer and drops the connection (DocsCoServer.js, "access deny"); a viewer's engine sends none of
 * them, so the relay just ignores them, with the messages that would end a save or mark one.
 */
const CHANGING = new Set(["getLock", "saveChanges", "isSaveLock", "unSaveLock", "unLockDocument"]);

/**
 * Ob eine Nachricht etwas ändern will und von jemandem kommt, der nur ansieht: nach seiner Rolle oder weil er so
 * in der Sitzung steht. Was die anderen im Kopf des Editors sehen, gilt damit auch hier.
 */
export const isFromViewer = (
  data: Incoming,
  { viewer }: { viewer: boolean },
  id: string,
  session: Pick<Session, "participants"> | undefined,
): boolean =>
  CHANGING.has(String(data.type)) &&
  (viewer || (session?.participants.some(({ connectionId, view }) => view && connectionId === id) ?? false));
