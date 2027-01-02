import { and, eq, inArray, sql } from "drizzle-orm";
import type { Queryable } from "../db/database";
import { invites, nodes, pendingShares, shares, signatureMails, signatureRequests } from "../db/schema";
import { ok, type Result } from "../result";
import type { UserId } from "./access";
import { createNumberedFolder } from "./store";

/** Wer die Dateien bekommt, und wie dort der Ordner heißt, in dem sie liegen. */
export type Recipient = { id: UserId; email: string; folderName: string };

/**
 * Gibt alle Dateien eines Kontos einem anderen (accounts/delete.ts). Was ganz oben lag, kommt dort in
 * einen eigenen Ordner, auch der Papierkorb: So stößt kein Name an einen vorhandenen, und die Person
 * sieht, was dazukam. Versionen, Bilder, Freigaben und offene Sitzungen hängen am Knoten und bleiben
 * von selbst; Links und Unterschriften-Vorgänge wechseln mit. Eine Freigabe an die Person, der die
 * Dateien jetzt gehören, fällt weg. Scheitert der Ordner, ist noch nichts geändert.
 */
export const transferFiles = (db: Queryable, from: UserId, to: Recipient): Result<null> => {
  const moving = db.select({ id: nodes.id }).from(nodes).where(eq(nodes.ownerId, from));
  if (!moving.get()) return ok(null);
  const folder = createNumberedFolder(db, to.id, to.folderName);
  if (!folder.ok) return folder;
  db.delete(shares)
    .where(and(eq(shares.userId, to.id), inArray(shares.nodeId, moving)))
    .run();
  db.delete(pendingShares)
    .where(and(eq(pendingShares.email, to.email.toLowerCase()), inArray(pendingShares.nodeId, moving)))
    .run();
  db.update(invites).set({ createdBy: to.id }).where(eq(invites.createdBy, from)).run();
  db.update(signatureRequests).set({ createdBy: to.id }).where(eq(signatureRequests.createdBy, from)).run();
  // Was noch hinausgeht, zählt ab jetzt für dieses Konto (signing/mails.ts).
  db.update(signatureMails)
    .set({ sentBy: to.id })
    .where(and(eq(signatureMails.sentBy, from), eq(signatureMails.status, "planned")))
    .run();
  db.update(nodes)
    .set({ ownerId: to.id, parentId: sql`coalesce(${nodes.parentId}, ${folder.value.node.id})` })
    .where(eq(nodes.ownerId, from))
    .run();
  return ok(null);
};
