import type { PdfViewer } from "./pdf-types";

/**
 * Lässt einen Klick oder Tipp warten, bis er dran ist. Solange die Engine zeichnet, stellt sie ihn
 * zurück, bis sie fertig ist (pdf/src/document.js OnMouseDown → pdf/src/viewer.js canInteract, paint).
 * Steht dann schon das nächste Zeichnen an, stellt er sich beim Abrufen wieder an, und die Engine
 * leert danach die ganze Liste (viewer.js afterPaintCallbacks): Der Tipp war weg. Das geschah etwa
 * beim Wechsel ins nächste Feld, gleich nachdem ein Wort übernommen wurde. Hier wird die Liste vor
 * dem Abrufen geleert, wer sich neu anstellt, bleibt darin.
 */
export const keepDeferredClicks = (
  viewer: Pick<PdfViewer, "afterPaintCallbacks" | "onAfterPaintCallback">,
): void => {
  viewer.afterPaintCallbacks = () => {
    for (const callback of viewer.onAfterPaintCallback.splice(0)) callback();
  };
};
