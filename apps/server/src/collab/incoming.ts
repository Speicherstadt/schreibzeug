/** Was der Hub an den Nachrichten einer Verbindung ändert oder verwirft, bevor session.ts sie sieht. */
import type { Incoming } from "./session";

/**
 * sdkjs announces its user in `auth` (docscoapi.js getAuthCommand). The relay replaces id and name
 * with the signed-in user's, so nobody can edit under someone else's name, and sets the mode from
 * the user's role, so someone who may only look joins as a viewer whatever the client says.
 */
export const withUser = (
  data: Incoming,
  connection: { user: { id: string; name: string }; viewer: boolean },
): Incoming =>
  data.type === "auth"
    ? {
        ...data,
        user: {
          ...(data.user as object | undefined),
          id: connection.user.id,
          username: connection.user.name,
        },
        ...(connection.viewer ? { mode: "view" } : {}),
      }
    : data;

/**
 * What a viewer may not send. DocsCoServer refuses getLock, saveChanges and isSaveLock from a
 * viewer and drops the connection (DocsCoServer.js, "access deny"); a viewer's engine sends none of
 * them, so the relay just ignores them, with the messages that would end a save or mark one.
 */
export const CHANGING = new Set(["getLock", "saveChanges", "isSaveLock", "unSaveLock", "unLockDocument"]);
