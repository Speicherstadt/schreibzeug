import { failureHere, ownFailure } from "../api/client";
import { m } from "../paraglide/messages";

/** Was in Engine, Konverter oder PDF-Code scheiterte, in Worten für die Person (`failureHere`). */
export const editorFailure = (error: unknown, text: string = m.in_editor_failed()): unknown =>
  failureHere(error, text);

/**
 * Ein Schritt, der hier im Browser läuft und nichts sendet: Scheitert er, heißt es nicht, der Server sei nicht
 * erreichbar (`messageOf`). Das Senden danach gehört nicht hinein.
 */
export const inEditor = async <T>(step: () => T | Promise<T>, text?: string): Promise<T> => {
  try {
    return await step();
  } catch (error) {
    throw editorFailure(error, text);
  }
};

/** Eine Datei vom Computer; zwischen Wählen und Lesen kann sie verschwinden (File API, NotFoundError). */
export const readPicked = async (file: File): Promise<Uint8Array> => {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    throw ownFailure(m.in_editor_file_gone(), error);
  }
};
