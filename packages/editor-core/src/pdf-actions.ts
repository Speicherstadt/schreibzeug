import type { PdfAction } from "./pdf-action-types";
import type { PdfEngineApi, PdfWindow } from "./pdf-types";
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
 * Engine weiter auf sie und schickt nichts mehr an die anderen (pdf/src/document.js CActionQueue: Start setzt
 * `canSave` auf false, erst Continue wieder auf true). So bricht JavaScript an einem Link ab, der kein
 * Formularfeld ist (CActionRunScript.Do). Ist die Aktion nicht mehr an der Reihe, kommt der Fehler nicht von
 * ihr und bleibt einer.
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
        const queue = api.getPDFDoc().GetActionsQueue();
        if (!queue.IsInProgress() || queue.curAction !== this) throw error;
        console.warn("A PDF action failed.", error);
        queue.Continue();
      }
    };
  }
};

/**
 * „Zurücksetzen“ lässt Felder aus, die es im PDF nicht gibt. Die Engine bricht am ersten davon ab
 * (pdf/src/document.js ResetForms): Die Felder davor zeigten dann den alten Wert, gespeichert wurde ein
 * anderer. Ohne Namen meint sie alle Felder; bleibt keiner übrig, ist deshalb nichts zu tun.
 */
export const resetKnownFields = ({ AscPDF }: Pick<PdfWindow, "AscPDF">): void => {
  const { prototype } = AscPDF.CPDFDoc;
  const reset = prototype.ResetForms;
  prototype.ResetForms = function (names, allExcept) {
    if (allExcept || names.length === 0) return reset.call(this, names, allExcept);
    const known = names.filter((name) => this.GetField(name));
    if (known.length === 0) return this.GetActionsQueue().Continue();
    return reset.call(this, known, allExcept);
  };
};

/**
 * Ob die Engine wegen eines Klicks nach der Adresse fragt. Ein PDF kann sie auch öffnen wollen, wenn die Maus
 * über einen Knopf fährt oder ein Feld den Fokus bekommt (ISO 32000-1, 12.6.3). Die rechte Taste öffnet das
 * Kontextmenü; an Links lässt die Engine sie selbst aus (pdf/src/annotations/link.js onMouseUp), an Knöpfen nicht
 * (pdf/src/forms/pushbutton.js onMouseUp).
 */
const isClick = (win: PdfWindow, api: PdfEngineApi): boolean => {
  const { global_mouseEvent: mouse, g_mouse_button_right: right } = win.AscCommon;
  if (mouse.Button === right) return false;
  const { MouseUp, MouseDown } = win.AscPDF.PDF_TRIGGERS_TYPES;
  const queue = api.getPDFDoc().GetActionsQueue();
  const trigger = queue.IsInProgress() ? queue.curAction?.GetTriggerType() : MouseUp;
  return trigger === MouseUp || trigger === MouseDown;
};

/**
 * Meldet die Adresse, wenn jemand auf einen Link oder Knopf im PDF klickt. Die Engine fragt, ob sie ihn öffnen
 * soll, und wartet auf eine der beiden Antworten (pdf/src/forms/formActions.js CActionURI). Die ist immer „nicht
 * öffnen“: Sie selbst öffnete jede Adresse, die in der Datei steht, ohne sie zu prüfen. Eine ungültige wie
 * „https://“ wird nicht gemeldet: Der Browser wirft darauf einen Fehler, und die Engine gälte als ausgefallen.
 */
export const pdfLinkOpens = (win: PdfWindow, api: PdfEngineApi) => {
  const opens = createListeners<string>();
  api.asc_registerCallback("asc_onOpenLinkPdfForm", (url, _open, decline) => {
    try {
      if (isClick(win, api) && URL.canParse(url)) opens.emit(url);
    } finally {
      decline();
    }
  });
  return opens.add;
};
