import type { InputContext } from "./engine-types";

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
  document: Pick<Document, "activeElement" | "getElementById">;
  AscCommon: { g_inputContext?: InputContext | null };
};

/**
 * Auf dem iPhone legt die Engine ihr Eingabefeld im PDF in die Zeichenfläche selbst (pdf/api.js
 * openDocument → common/text_input2.js appendInputToCanvas mit „id_viewer“, einem canvas). Was in
 * einem canvas steht, stellt der Browser nicht dar: Das Feld bekommt Tasten, aber keinen Text. Es
 * kommt daneben und bleibt für Berührungen durchlässig, wie die Engine es anlegt; `showKeyboard`
 * würde das ändern, und seine Berührungen gingen im PDF ins Leere (id_viewer_overlay fehlt).
 */
const takeOutOfCanvas = (input: HTMLElement, holder: HTMLElement | null): void => {
  const canvas = input.closest("canvas");
  if (canvas && holder) canvas.after(holder);
};

/**
 * Am Handy: Wer mit dem Finger ein Formular- oder Textfeld eines PDFs öffnet, kann hineinschreiben.
 * Im mobilen Modus öffnet die Engine die Tastatur nach einem Tipp selbst, im PDF aber nicht
 * (word/Drawing/mobileTouchManager.js onTouchEnd): In einem Formularfeld meldet GetContextMenuType
 * keinen Cursor, und in einem Textfeld fragt showKeyboard nach canEnterText, das mit der
 * Einschränkung auf Anmerkungen falsch ist (pdf/api.js; pdf.ts contentReady).
 *
 * Es geschieht in `touchend`, weil iOS die Tastatur nur in der Berührung öffnet (#97); `pointerup`,
 * in dem die Engine den Tipp verarbeitet, kommt davor. Ein Tipp daneben oder auf ein Kästchen gibt die
 * Tasten zurück und schließt die Tastatur, ein Wischen ändert nichts.
 */
export const openKeyboardInFields = (
  win: KeyboardWindow,
  input: () => HTMLElement,
  canWrite: () => boolean,
): void => {
  const onTap = (event: TouchEvent) => {
    const field = input();
    if (canWrite()) {
      // Ohne die nachgestellten Mausereignisse, die den Fokus auf die Seite setzen könnten (Touch Events).
      event.preventDefault();
      takeOutOfCanvas(field, win.document.getElementById("area_id_main"));
      // Auf Android ist das Feld nach einem Tipp kurz schreibgeschützt, damit keine Tastatur aufgeht
      // (common/text_input2.js preventVirtualKeyboard).
      win.AscCommon.g_inputContext?.enableVirtualKeyboard();
      field.focus();
    } else if (win.document.activeElement === field) field.blur();
  };
  win.addEventListener("touchstart", ({ touches }) => {
    // Ein zweiter Finger zoomt; das Ende des ersten ist dann kein Tipp (isTap).
    if (touches.length !== 1) return;
    const start = touches[0];
    win.addEventListener("touchend", (event) => isTap(start, event) && onTap(event), { once: true });
  });
};
