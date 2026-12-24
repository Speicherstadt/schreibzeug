import type { PdfDocument, PdfViewer } from "./pdf-types";

type PaintedDocument = Pick<PdfDocument, "CollaborativeEditing"> & {
  Viewer: Pick<PdfViewer, "afterPaintCallbacks" | "onAfterPaintCallback">;
};

/**
 * Lässt einen Klick oder Tipp warten, bis die Engine gezeichnet hat. So lange stellt sie ihn zurück
 * (pdf/src/document.js OnMouseDown → pdf/src/viewer.js canInteract, paint). Steht dann schon das
 * nächste Zeichnen an, stellt er sich beim Abrufen wieder an, und die Engine leert danach die ganze
 * Liste (viewer.js afterPaintCallbacks): Der Tipp war weg. Das geschah etwa beim Wechsel ins nächste
 * Feld, gleich nachdem ein Wort übernommen wurde. Hier wird die Liste vor dem Abrufen geleert, wer
 * sich neu anstellt, bleibt darin.
 *
 * Wartet die Engine auf das Relay, verfällt er wie bei ihr: Welches Feld er trifft, fragt sie erst
 * beim Abrufen, dort, wo die Maus dann ist (viewer.js getPageFieldByMouse), und bis zur Antwort kann
 * viel Zeit vergehen. Auch ohne Verbindung hält sie die Sperre (common/apiBase.js sync_StartAction).
 */
export const keepDeferredClicks = ({ Viewer, CollaborativeEditing }: PaintedDocument): void => {
  const waiting = Viewer.onAfterPaintCallback;
  Viewer.afterPaintCallbacks = () => {
    for (const callback of waiting.splice(0)) callback();
    if (CollaborativeEditing.Get_GlobalLock()) waiting.length = 0;
  };
};
