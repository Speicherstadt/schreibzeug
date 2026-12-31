import { z } from "zod";

/*
 * Die eigenen Nachrichten des Relays an die Editoren (`schreibzeug:…`), neben denen von sdkjs auf
 * demselben WebSocket (docs/internals/collaboration-protocol.md): apps/server src/collab sendet sie,
 * packages/editor-core liest sie, `schreibzeug:closing` apps/web (use-server-closing.ts). Während eines
 * Updates können beide Seiten verschieden alt sein. Deshalb bleiben unbekannte Felder erlaubt, und die
 * Prüfung eines Feldes wird nicht strenger: Eine Nachricht, die nicht passt, übergeht der Editor. Ohne
 * `schreibzeug:session` öffnet er dann nicht, ohne `schreibzeug:saved` hält er die Sitzung für
 * ungespeichert und speichert immer wieder.
 */
export const collabMessageSchema = z.discriminatedUnion("type", [
  /** Zuerst auf jeder Verbindung: die Version, an der die Sitzung begann, und ihr Schlüssel. */
  z.object({ type: z.literal("schreibzeug:session"), baseVersion: z.number(), key: z.string() }),
  /**
   * Wie viele Änderungen des Protokolls die neueste gespeicherte Version enthält; -1, wenn sie auch
   * welche enthält, die ein Rückgängig aus dem Protokoll gestrichen hat. Dazu dessen Länge und wie
   * oft es gekürzt wurde, was die Nachrichten von sdkjs nicht immer sagen; ein Server von vor diesen
   * Feldern sendet sie nicht.
   */
  z.object({
    type: z.literal("schreibzeug:saved"),
    index: z.number().int().min(-1),
    length: z.number().int().nonnegative().optional(),
    cuts: z.number().int().nonnegative().optional(),
  }),
  /**
   * Der Server fährt herunter. `saveAfter`: nach wie vielen ms dieser Editor speichern soll, was dann noch
   * offen ist; ohne soll er es nicht, etwa weil die Person nur zusieht.
   */
  z.object({ type: z.literal("schreibzeug:closing"), saveAfter: z.number().nonnegative().optional() }),
]);
export type CollabMessage = z.infer<typeof collabMessageSchema>;
