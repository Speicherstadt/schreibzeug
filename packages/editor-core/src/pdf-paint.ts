import type { MousePosition, PdfDocument, PdfViewer } from "./pdf-types";

type PaintedDocument = {
  CollaborativeEditing: Pick<PdfDocument["CollaborativeEditing"], "Get_GlobalLock">;
  Viewer: Pick<PdfViewer, "afterPaintCallbacks" | "onAfterPaintCallback">;
};

type ClickedDocument = Pick<PdfDocument, "OnMouseDown" | "OnMouseUp"> & {
  Viewer: Pick<PdfViewer, "canInteract" | "paint">;
};

/**
 * Lässt einen Klick oder Tipp warten, bis die Engine gezeichnet hat. So lange stellt sie ihn zurück
 * (pdf/src/document.js OnMouseDown → pdf/src/viewer.js canInteract, paint). Steht dann schon das
 * nächste Zeichnen an, stellt er sich beim Abrufen wieder an, und die Engine leert danach die ganze
 * Liste (viewer.js afterPaintCallbacks): Der Tipp war weg. Das geschah etwa beim Wechsel ins nächste
 * Feld, gleich nachdem ein Wort übernommen wurde. Hier wird die Liste vor dem Abrufen geleert, wer
 * sich neu anstellt, bleibt darin.
 *
 * Wartet die Engine auf das Relay, verfällt er wie bei ihr: Bis zur Antwort kann viel Zeit vergehen,
 * und ist die Seite dann gescrollt, träfe er ein anderes Feld. Auch ohne Verbindung hält sie die
 * Sperre (common/apiBase.js sync_StartAction).
 */
export const keepDeferredClicks = ({ Viewer, CollaborativeEditing }: PaintedDocument): void => {
  const waiting = Viewer.onAfterPaintCallback;
  Viewer.afterPaintCallbacks = () => {
    for (const callback of waiting.splice(0)) callback();
    if (CollaborativeEditing.Get_GlobalLock()) waiting.length = 0;
  };
};

/**
 * Lässt einen Klick das Feld treffen, auf das geklickt wurde. Die Engine merkt sich die Stelle, sucht
 * das Feld aber unter der Maus (pdf/src/viewer.js getPageFieldByMouse), und die kann schon woanders
 * sein, wenn sie den Klick nach dem Zeichnen oder nach dem Laden einer Schrift abruft
 * (pdf/src/document.js OnMouseDown, checkFieldFont): Der Text landete im falschen Feld. Für die Dauer
 * des Aufrufs steht die Maus deshalb an der Stelle des Klicks. Wurde dazwischen gescrollt, gilt die
 * Stelle im Fenster, nicht die auf der Seite.
 *
 * Auch wie oft geklickt wurde, liest die Engine erst dann (pdf/src/annotations/freeText.js onMouseUp): Das
 * erste Loslassen eines Doppelklicks galt nach dem Zeichnen als zweites. Es öffnete das Textfeld, das zweite
 * markierte darin alles, und die nächste Taste ersetzte den Text (#606).
 */
export const clickWhereMade = (doc: ClickedDocument): void => {
  for (const name of ["OnMouseDown", "OnMouseUp"] as const) {
    const click = doc[name];
    /** Der Klick, wie er gemacht wurde; stellt sich so lange an, wie die Engine zeichnet. */
    const clickAsMade = (made: MousePosition, mouse: MousePosition): void => {
      if (!doc.Viewer.canInteract()) {
        doc.Viewer.paint(null, () => clickAsMade(made, mouse));
        return;
      }
      const { X, Y, ClickCount } = mouse;
      Object.assign(mouse, made);
      try {
        click.call(doc, made.X, made.Y, mouse);
      } finally {
        Object.assign(mouse, { X, Y, ClickCount });
      }
    };
    doc[name] = (X, Y, mouse) => clickAsMade({ X, Y, ClickCount: mouse.ClickCount }, mouse);
  }
};

/** Kein Klick geht verloren, während die Engine zeichnet, und jeder trifft die Stelle, auf die geklickt wurde. */
export const followClicks = (doc: PdfDocument): void => {
  keepDeferredClicks(doc);
  clickWhereMade(doc);
};
