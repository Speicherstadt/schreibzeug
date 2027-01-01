import { failureHere, ownFailure } from "../api/client";
import { m } from "../paraglide/messages";

/** Was in Engine, Konverter oder PDF-Code scheiterte, in Worten für die Person (`failureHere`). */
export const editorFailure = (error: unknown): unknown => failureHere(error, m.in_editor_failed());

/**
 * Ein Schritt, der hier im Browser läuft und nichts sendet: Scheitert er, heißt es nicht, der Server sei nicht
 * erreichbar (`messageOf`). Das Senden danach gehört nicht hinein.
 */
export const inEditor = async <T>(step: () => T | Promise<T>): Promise<T> => {
  try {
    return await step();
  } catch (error) {
    throw editorFailure(error);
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
