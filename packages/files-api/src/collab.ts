import { z } from "zod";

/*
 * Die eigenen Nachrichten des Relays an die Editoren (`schreibzeug:…`), neben denen von sdkjs auf
 * demselben WebSocket (docs/collaboration.md): apps/server src/collab sendet sie,
 * packages/editor-core liest sie. Während eines Updates können beide Seiten verschieden alt sein.
 * Deshalb bleiben unbekannte Felder erlaubt. Eine Nachricht, die nicht passt, übergeht der Editor;
 * ein Feld strenger zu prüfen oder ein neues zu verlangen trennt also ältere Server ab.
 */
export const collabMessageSchema = z.discriminatedUnion("type", [
  /** Zuerst auf jeder Verbindung: die Version, an der die Sitzung begann, und ihr Schlüssel. */
  z.object({ type: z.literal("schreibzeug:session"), baseVersion: z.number(), key: z.string() }),
  /** Wie viele Änderungen des Protokolls die neueste gespeicherte Version enthält. */
  z.object({ type: z.literal("schreibzeug:saved"), index: z.number().int().nonnegative() }),
]);
export type CollabMessage = z.infer<typeof collabMessageSchema>;
