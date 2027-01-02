import { type EditorKind, framePath } from "@schreibzeug/editor-core";
import { expectOk, isApiFailure, isOwnFailure, isUnanswered, messageOf, refusedStatus } from "../api/client";
import { reasonOf } from "../lib/reason";
import { m } from "../paraglide/messages";
import { ENGINE_PATH } from "./engine";

/** Was sich nicht öffnet und was es heißt, wenn es an der Datei selbst liegt. */
export type Unopened = { lead: () => string; unreadable: () => string };

const FILE: Unopened = { lead: m.open_failure_file, unreadable: m.convert_page_unreadable };

/** So lange wartet die Nachfrage, ob der Server antwortet: Auf einer langsamen Leitung dauert es ein paar Sekunden. */
const ASK_MS = 10_000;

/**
 * So sagt es editor-core, wenn nicht alles da ist (frame.ts, document.ts), und so die Engine, wenn ihr ein Skript oder
 * eine Schrift fehlt (common/errorCodes.js `LoadingScriptError`, `LoadingFontError`) oder das Relay sie wegschickt,
 * während sie noch lädt (`CoAuthoringDisconnect`, `AccessDeny`, `UserDrop`, `SessionAbsolute`; apps/server
 * collab/limits.ts ENGINE_CLOSE).
 */
const INCOMPLETE =
  /^The (editor engine (is missing|did not load)|document did not open in time|engine reported error -(2[46]|18|23|100|120)\b)/;

/** Ob etwas nicht geladen ist, das zum Öffnen nötig ist. Dann sagt der Fehler nichts über die Datei. */
const isIncomplete = (error: unknown): boolean =>
  INCOMPLETE.test(reasonOf(error)) || isUnanswered(error) || refusedStatus(error) !== undefined;

/**
 * Ob der Server antwortet, und womit. Engine, Rahmen und Konverter sagen nur, dass etwas fehlt, nicht warum. Gefragt ist
 * die Seite des Rahmens, am Zwischenspeicher des Browsers vorbei: Daraus käme sie auch ohne Netz.
 */
const askServer = (kind: EditorKind): Promise<void> =>
  expectOk(fetch(framePath(kind, ENGINE_PATH), { cache: "no-store", signal: AbortSignal.timeout(ASK_MS) }));

/**
 * Warum sich etwas nicht öffnet und was zu tun ist, in Worten für die Person; der technische Fehler steht in der
 * Konsole. An der Datei liegt es erst, wenn der Server antwortet und alles andere geladen ist.
 */
export const whyNotOpened = async (
  error: unknown,
  kind: EditorKind,
  { lead, unreadable }: Unopened = FILE,
): Promise<string> => {
  console.error(error);
  // Was der Server oder die App selbst dazu sagt, etwa zu Bildern, die zu groß sind (bitmaps.ts), ist schon der Grund.
  const reason =
    isApiFailure(error) || isOwnFailure(error)
      ? messageOf(error)
      : await askServer(kind).then(
          () => (isIncomplete(error) ? m.open_failure_incomplete() : unreadable()),
          (failure) => `${messageOf(failure)} ${m.open_failure_later()}`,
        );
  return `${lead()} ${reason}`;
};
