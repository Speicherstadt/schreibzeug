import { type EditorKind, type EngineFrame, framePath, mountEngineFrame } from "@schreibzeug/editor-core";
import { expectOk, failureHere, messageOf, ownFailure } from "../api/client";
import { m } from "../paraglide/messages";
import { ENGINE_PATH } from "./engine";

/** So lange wartet die Nachfrage, ob der Server antwortet. */
const ASK_MS = 10_000;

/**
 * Warum die Engine nicht geladen hat. Ihr Rahmen erfährt es nicht (editor-core frame.ts), deshalb fragt die App noch
 * einmal nach seiner Seite, am Zwischenspeicher des Browsers vorbei: Daraus käme sie auch ohne Netz.
 */
const reasonNotLoaded = async (kind: EditorKind): Promise<string> => {
  const page = fetch(framePath(kind, ENGINE_PATH), {
    cache: "no-store",
    signal: AbortSignal.timeout(ASK_MS),
  });
  return expectOk(page).then(() => m.open_failure_engine(), messageOf);
};

/** Lädt die Engine in `host`. Scheitert das, steht im Fehler, warum; ist die Datei da schon zu, fragt niemand mehr. */
export const mountEngine = (
  host: HTMLElement,
  kind: EditorKind,
  isClosed: () => boolean,
): Promise<EngineFrame> =>
  mountEngineFrame(host, { kind, enginePath: ENGINE_PATH }).catch(async (error: unknown) => {
    if (isClosed()) throw error;
    // Sagt in der Entwicklung, dass `engine:prepare` fehlt.
    console.error(error);
    throw ownFailure(await reasonNotLoaded(kind), error);
  });

/** Warum sich die Datei nicht öffnet, in Worten für die Person; der technische Fehler steht in der Konsole. */
export const openFailure = (error: unknown): string => messageOf(failureHere(error, m.open_failure_file()));
