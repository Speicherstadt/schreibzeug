import { z } from "zod";

/*
 * Die eigenen Nachrichten des Relays an die Editoren (`schreibzeug:…`), neben denen von sdkjs auf
 * demselben WebSocket (docs/collaboration.md): apps/server src/collab sendet sie,
 * packages/editor-core liest sie. Während eines Updates können beide Seiten verschieden alt sein.
 * Deshalb bleiben unbekannte Felder erlaubt, und die Prüfung eines Feldes wird nicht strenger: Eine
 * Nachricht, die nicht passt, übergeht der Editor. Ohne `schreibzeug:session` öffnet er dann nicht,
 * ohne `schreibzeug:saved` hält er die Sitzung für ungespeichert und speichert immer wieder. Kennt er
 * `schreibzeug:closing` noch nicht, speichert er nur in seinem eigenen Takt.
 */
export const collabMessageSchema = z.discriminatedUnion("type", [
  /** Zuerst auf jeder Verbindung: die Version, an der die Sitzung begann, und ihr Schlüssel. */
  z.object({ type: z.literal("schreibzeug:session"), baseVersion: z.number(), key: z.string() }),
  /** Wie viele Änderungen des Protokolls die neueste gespeicherte Version enthält. */
  z.object({ type: z.literal("schreibzeug:saved"), index: z.number().int().nonnegative() }),
  /** Der Server fährt gleich herunter und wartet kurz: Wer Ungespeichertes hat, speichert jetzt. */
  z.object({ type: z.literal("schreibzeug:closing") }),
]);
export type CollabMessage = z.infer<typeof collabMessageSchema>;

/**
 * Was der Editor auf `schreibzeug:closing` antwortet, und noch einmal, sobald es sich ändert: ob bei
 * ihm etwas offen ist, auch Text, den die Engine noch nicht gesendet hat. Ein älterer Editor
 * antwortet nicht.
 */
export const closingAnswerSchema = z.object({ type: z.literal("schreibzeug:closing"), pending: z.boolean() });
export type ClosingAnswer = z.infer<typeof closingAnswerSchema>;
