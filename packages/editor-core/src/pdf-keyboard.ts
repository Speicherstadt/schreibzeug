import type { InputContext } from "./engine-types";
import type { PdfEngineApi } from "./pdf-types";

/**
 * Wie weit ein Finger wandern darf und noch tippt statt zu scrollen, in CSS-Pixeln je Richtung; so
 * viel wie in der Engine (common/Scrolls/mobileTouchManagerBase.js MoveMinDist).
 */
const TAP_DISTANCE = 20;

type TouchPoint = { clientX: number; clientY: number };

const isNear = (start: TouchPoint | undefined, end: TouchPoint | undefined): boolean =>
  start !== undefined &&
  end !== undefined &&
  Math.abs(end.clientX - start.clientX) <= TAP_DISTANCE &&
  Math.abs(end.clientY - start.clientY) <= TAP_DISTANCE;

/** Ob die Berührung, die mit diesem Punkt begann, hier als Tipp mit einem Finger endet. */
const isTap = (start: TouchPoint | undefined, { touches, changedTouches }: TouchEvent): boolean =>
  touches.length === 0 && changedTouches.length === 1 && isNear(start, changedTouches[0]);

type KeyboardWindow = Pick<Window, "addEventListener"> & {
  document: Pick<Document, "activeElement">;
  AscCommon: { g_inputContext?: InputContext | null };
};

/**
 * Auf iPhone und iPad legt die Engine ihr Eingabefeld im PDF in die Zeichenfläche selbst (pdf/api.js
 * openDocument → common/text_input2.js appendInputToCanvas mit „id_viewer“, einem canvas). Was in
 * einem canvas steht, stellt der Browser nicht dar: Das Feld bekommt Tasten, aber keinen Text. Es
 * kommt daneben und bleibt für Berührungen durchlässig, wie die Engine es anlegt; `showKeyboard`
 * würde das ändern, und seine Berührungen gingen im PDF ins Leere (id_viewer_overlay fehlt).
 */
export const takeInputOutOfCanvas = (input: HTMLElement): void => {
  const holder = input.closest("#area_id_main");
  if (holder) holder.closest("canvas")?.after(holder);
};

/**
 * Übernimmt ein Wort, das die Bildschirmtastatur noch nicht bestätigt hat (Wortvorschläge), bevor die
 * Engine den Tipp verarbeitet. Sie selbst tut es auf Android erst danach
 * (common/Scrolls/mobileTouchManagerBase.js checkPointerMultiTouchRemove): Dann ist das Feld schon
 * verlassen, und das Wort fehlt in der Datei, oder sie stürzt in einem Textfeld ab
 * (pdf/src/document.js CPDFCompositeInput.end). `touchstart` kommt vor `pointerup`.
 */
export const finishWordOnTouch = (win: KeyboardWindow): void =>
  win.addEventListener("touchstart", () => win.AscCommon.g_inputContext?.apiCompositeEnd());

/**
 * Übernimmt ein unbestätigtes Wort auch vor dem Speichern (#339), hier in `Save` selbst, damit es für
 * Strg+S, Strg+P und PDF/A gilt. Die Engine verlässt darin zuerst das Feld (pdf/src/viewer.js Save →
 * pdf/src/document.js BlurActiveObject) und übernähme das Wort erst mit dem Ende der Eingabe: Dann steht
 * es im Feld, fehlt aber in der Datei.
 */
export const finishWordBeforeSave = (
  win: Pick<KeyboardWindow, "AscCommon">,
  renderer: { Save(): Uint8Array | null },
): void => {
  const save = renderer.Save;
  renderer.Save = () => {
    win.AscCommon.g_inputContext?.apiCompositeEnd();
    return save.call(renderer);
  };
};

/**
 * Zu zweit gilt für ein mit einer Eingabemethode geschriebenes Wort im Formularfeld dasselbe wie allein
 * (#339). Allein nimmt die Engine es am Ende zurück und schreibt es mit `EnterText` neu; das achtet auf
 * die Höchstlänge und merkt vor, dass der Wert beim Verlassen des Felds zu übernehmen ist
 * (pdf/src/forms/text.js, combobox.js). Zu zweit lässt sie das aus (pdf/src/document.js
 * CPDFCompositeInput.end, canSquashChanges): Das Wort stünde nur im offenen Feld und fehlte in der Datei
 * und bei den anderen. Ein offenes Feld hat aber seinen eigenen Verlauf (`LocalHistory`), der nicht zu den
 * anderen geht; darin darf sie auch zu zweit zurückgehen.
 *
 * Nach dem „Rückgängig“ zu einer Notiz schreibt sie bei offenem Feld in den Verlauf des Dokuments
 * (pdf-history.ts). Zu zweit beginnt ein Wort darum im Verlauf des Felds, wie nach dem Klick hinein. Nicht
 * schon nach dem „Rückgängig“ und nicht allein: Kommt jemand dazu, sucht die Engine das Zurückgenommene
 * im gerade benutzten Verlauf (common/apiBase.js _unlockDocument).
 */
export const keepComposedWord = (
  api: Pick<PdfEngineApi, "Begin_CompositeInput" | "End_CompositeInput" | "compositeInput" | "getPDFDoc">,
): void => {
  const begin = api.Begin_CompositeInput;
  const end = api.End_CompositeInput;
  api.Begin_CompositeInput = () => {
    const doc = api.getPDFDoc();
    const isWriting = doc.activeForm?.IsInForm() && doc.activeForm.canBeginCompositeInput();
    if (isWriting && !doc.CollaborativeEditing.Is_SingleUser()) doc.SetLocalHistory();
    begin.call(api);
  };
  api.End_CompositeInput = () => {
    const { compositeInput: input } = api;
    const doc = api.getPDFDoc();
    const { activeForm, CollaborativeEditing, LocalHistory } = doc;
    if (!input || !activeForm?.IsInForm()) return end.call(api);
    // Bis das Relay antwortet, verwürfe die Engine das neue `EnterText` (document.js IsSelectionLocked).
    // Im Verlauf des Dokuments geht sie nur allein zurück; kommt jemand mitten im Wort dazu, nicht mehr.
    // Dann bleibt das Wort, wie es dasteht, und ist nur vorzumerken. Abgebrochen gibt es keins.
    const isInFieldHistory = doc.GetHistory() === LocalHistory && LocalHistory.Index >= input.startPoint;
    const entersAgain =
      !CollaborativeEditing.Get_GlobalLock() && (input.canSquashChanges() || isInFieldHistory);
    const hasWord = input.getMaxPos() > 0;
    input.canSquashChanges = () => entersAgain;
    end.call(api);
    if (!entersAgain && hasWord) activeForm.SetNeedCommit(true);
  };
};

/** Kein Wort einer Eingabemethode geht im PDF verloren, weder beim Speichern noch zu zweit. */
export const keepWords = (win: Pick<KeyboardWindow, "AscCommon">, api: PdfEngineApi): void => {
  finishWordBeforeSave(win, api.getDocumentRenderer());
  keepComposedWord(api);
};

/**
 * Am Handy: Wer mit dem Finger ein Formular- oder Textfeld eines PDFs öffnet, kann hineinschreiben.
 * Im mobilen Modus öffnet die Engine die Tastatur nach einem Tipp selbst, im PDF aber nicht
 * (word/Drawing/mobileTouchManager.js onTouchEnd): Beim ersten Tipp in ein Formularfeld meldet
 * GetContextMenuType keinen Cursor, danach und in einem Textfeld fragt showKeyboard nach
 * canEnterText, das mit der Einschränkung auf Anmerkungen falsch ist (pdf/api.js; pdf.ts
 * contentReady).
 *
 * Es geschieht in `touchend`, weil iOS die Tastatur nur in der Berührung öffnet (#97); `pointerup`,
 * in dem die Engine den Tipp verarbeitet, kommt davor. Ein Tipp daneben oder auf ein Kästchen gibt die
 * Tasten zurück und schließt die Tastatur, ein Wischen ändert nichts. Auch ein langer Druck nicht: Er
 * öffnet das Kontextmenü, und mit dem Fokus im Dokument schlösse es sich gleich wieder. Ob er lang
 * genug war, entscheidet die Engine (common/Scrolls/mobileTouchManagerBase.js
 * checkDesktopModeContextMenuEnd); ihr Rechtsklick kommt in `pointerup`, also vor `touchend`.
 */
export const openKeyboardInFields = (
  win: KeyboardWindow,
  input: () => HTMLElement,
  canWrite: () => boolean,
  onContextMenu: (listener: () => void) => void,
): void => {
  const touch: { start: TouchPoint | undefined } = { start: undefined };
  // Ein zweiter Finger zoomt; dann ist auch das Ende des ersten kein Tipp.
  win.addEventListener("touchstart", ({ touches }) => {
    touch.start = touches.length === 1 ? touches[0] : undefined;
  });
  // Einmal zu weit gewandert, ist es ein Wischen, auch wenn der Finger zurückkommt
  // (word/Drawing/mobileTouchManager.js onTouchMove, MoveAfterDown).
  win.addEventListener("touchmove", ({ touches }) => {
    if (!isNear(touch.start, touches[0])) touch.start = undefined;
  });
  const forget = () => {
    touch.start = undefined;
  };
  win.addEventListener("touchcancel", forget);
  onContextMenu(forget);
  win.addEventListener("touchend", (event) => {
    if (!isTap(touch.start, event)) return;
    const field = input();
    if (canWrite()) {
      // Ohne die nachgestellten Mausereignisse, die den Fokus auf die Seite setzen könnten (Touch Events).
      event.preventDefault();
      // Auf Android ist das Textfeld der Engine nach einem Tipp schreibgeschützt, damit keine Tastatur
      // aufgeht, in Firefox auf Dauer (common/text_input2.js preventVirtualKeyboard). Das Element auf
      // dem iPhone würde damit Berührungen abfangen.
      if (field.matches("textarea")) win.AscCommon.g_inputContext?.setReadOnlyWrapper(false);
      field.focus();
    } else if (win.document.activeElement === field) field.blur();
  });
};
