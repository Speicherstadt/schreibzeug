/**
 * The desktop app's commands, which its menu bar held (apps/desktop src-tauri/src/lib.rs). The app
 * marks every page it shows with `window.schreibzeugDesktop`; a command is a navigation to an
 * address the app catches before it loads, so no page needs native calls for it.
 */

export type DesktopCommand = "work-locally" | "choose-folder" | "choose-server";

/** Whether this page runs in the desktop app's window. */
export const inDesktopApp = (): boolean =>
  (window as { schreibzeugDesktop?: unknown }).schreibzeugDesktop === true;

/** The address that asks the app for the command (lib.rs ACTION_HOST); .invalid never loads. */
export const desktopCommandUrl = (command: DesktopCommand): string =>
  `https://desktop.schreibzeug.invalid/${command}`;

export const runDesktopCommand = (command: DesktopCommand): void =>
  window.location.assign(desktopCommandUrl(command));

/**
 * Ob das Fenster zugehen darf: ja oder noch nicht, weil der Editor speichert (`slow`: schon lange, er fragt die
 * Person). Ist das Speichern gescheitert oder hält etwas anderes das Fenster, fragt ein Dialog sie (`asking`), bis sie
 * geht oder bleibt (`stays`). Eine App, die nur ja und nein kennt, schließt bei allem außer `false`.
 */
export type MayClose = boolean | "slow" | "asking" | "stays";

/**
 * So lange gilt eine Antwort für alle, die gerade fragen: das Fenster und das Ende der App, die alle 20 ms fragt
 * (asking.rs POLL). Später ist jede Frage eine neue: Das Fenster blieb offen.
 */
export const ANSWER_MS = 1_000;

/**
 * Was das Fenster gerade halten kann: der offene Editor, Text, der auf die Anmeldung wartet, und was hochlädt oder
 * scheiterte.
 */
const holding = new Set<() => MayClose>();

/** Frei ist das Fenster erst, wenn es niemand mehr hält; sonst gilt die erste andere Antwort. */
const answerForAll = (): MayClose => {
  for (const mayClose of holding) {
    const answer = mayClose();
    if (answer !== true) return answer;
  }
  return true;
};

/**
 * Die Frage der App an die Seite, bevor sie das Fenster schließt, immer wieder, bis die Antwort feststeht
 * (src-tauri/src/asking.rs). Ergibt, was das Antworten beendet; ohne Antwort schließt das Fenster.
 */
export const answerMayClose = (mayClose: () => MayClose): (() => void) => {
  const page = window as { schreibzeugMayClose?: () => MayClose };
  holding.add(mayClose);
  page.schreibzeugMayClose = answerForAll;
  return () => {
    holding.delete(mayClose);
    if (holding.size === 0) delete page.schreibzeugMayClose;
  };
};
