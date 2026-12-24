import type { PdfAction, PdfEngineApi, PdfWindow } from "./pdf-types";
import { createListeners } from "./view";

/** Die Aktionen, die ein Klick auf einen Link oder Knopf im PDF auslösen kann. */
const ACTIONS = [
  "CActionGoTo",
  "CActionNamed",
  "CActionURI",
  "CActionHideShow",
  "CActionReset",
  "CActionRunScript",
] as const;

/**
 * Eine Aktion, die mit einem Fehler abbricht, beendet die Warteschlange wie eine fertige. Sonst wartet die
 * Engine weiter auf sie und schickt und speichert nichts mehr (pdf/src/document.js CActionQueue: Start setzt
 * `canSave` auf false, erst Continue wieder auf true). So bricht „Zurücksetzen“ ab, wenn es eines der Felder
 * nicht gibt (ResetForms), und JavaScript an einem Link, der kein Formularfeld ist (CActionRunScript.Do).
 */
export const finishFailedActions = (win: PdfWindow, api: PdfEngineApi): void => {
  for (const name of ACTIONS) {
    const action = win.AscPDF[name]?.prototype;
    if (!action) continue;
    const run = action.Do;
    action.Do = function (this: PdfAction, ...args: unknown[]) {
      try {
        return run.apply(this, args);
      } catch (error) {
        console.warn("A PDF action failed.", error);
        const queue = api.getPDFDoc().GetActionsQueue();
        if (queue.IsInProgress() && queue.curAction === this) queue.Continue();
      }
    };
  }
};

/**
 * Meldet die Adresse, wenn jemand auf einen Link im PDF klickt. Die Engine fragt, ob sie ihn öffnen soll,
 * und wartet auf eine der beiden Antworten (pdf/src/forms/formActions.js CActionURI). Die ist immer „nicht
 * öffnen“: Sie selbst öffnete jede Adresse, die in der Datei steht, ohne sie zu prüfen.
 */
export const pdfLinkOpens = (api: PdfEngineApi) => {
  const opens = createListeners<string>();
  api.asc_registerCallback("asc_onOpenLinkPdfForm", (url, _open, decline) => {
    try {
      opens.emit(url);
    } finally {
      decline();
    }
  });
  return opens.add;
};
