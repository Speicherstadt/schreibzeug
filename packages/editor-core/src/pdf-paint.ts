import type { MousePosition, PdfViewer } from "./pdf-types";

/** Führt etwas so aus, als stünde die Maus noch, wo sie war. */
const withMouseAt = (mouse: MousePosition, { X, Y }: MousePosition, run: () => void): void => {
  const now = { X: mouse.X, Y: mouse.Y };
  Object.assign(mouse, { X, Y });
  try {
    run();
  } finally {
    Object.assign(mouse, now);
  }
};

/**
 * Lässt einen Klick oder Tipp warten, bis er dran ist. Solange die Engine zeichnet, stellt sie ihn
 * zurück, bis sie fertig ist (pdf/src/document.js OnMouseDown → pdf/src/viewer.js canInteract, paint).
 * Steht dann schon das nächste Zeichnen an, stellt er sich beim Abrufen wieder an, und die Engine
 * leert danach die ganze Liste (viewer.js afterPaintCallbacks): Der Tipp war weg. Das geschah etwa
 * beim Wechsel ins nächste Feld, gleich nachdem ein Wort übernommen wurde. Hier wird die Liste vor
 * dem Abrufen geleert, wer sich neu anstellt, bleibt darin.
 *
 * So wartet ein Klick auch, bis das Relay eine Sperre beantwortet, und damit länger. Welches Feld er
 * trifft, fragt die Engine erst beim Abrufen, dort, wo die Maus dann ist (viewer.js
 * getPageFieldByMouse); deshalb behält jeder die Stelle, an der er sich angestellt hat. Ohne
 * Verbindung verfällt er wie in der Engine: Er käme sonst irgendwann später, und bis dahin zeichnete
 * sie ohne Pause.
 */
export const keepDeferredClicks = (
  viewer: Pick<PdfViewer, "afterPaintCallbacks" | "onAfterPaintCallback">,
  mouse: MousePosition,
  isDisconnected: () => boolean,
): void => {
  const waiting = viewer.onAfterPaintCallback;
  waiting.push = (...callbacks) => {
    const place = { X: mouse.X, Y: mouse.Y };
    const placed = callbacks.map((callback) => () => withMouseAt(mouse, place, callback));
    return Array.prototype.push.apply(waiting, placed);
  };
  viewer.afterPaintCallbacks = () => {
    for (const callback of waiting.splice(0)) callback();
    if (isDisconnected()) waiting.length = 0;
  };
};
