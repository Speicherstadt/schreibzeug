import type { MousePosition, PdfDocument, PdfViewer } from "./pdf-types";

type ClickDocument = Pick<PdfDocument, "pagesTransform" | "OnMouseDown" | "OnMouseUp"> & {
  Viewer: Pick<
    PdfViewer,
    "x" | "y" | "endVisiblePage" | "getPageByCoords" | "afterPaintCallbacks" | "onAfterPaintCallback"
  >;
};

/**
 * Merkt sich, worauf die Maus auf der Seite zeigt, und sagt später, wo im Fenster das dann ist: Bis
 * dahin kann gescrollt oder gezoomt worden sein. Hin und zurück rechnet die Engine mit derselben
 * Matrix (pdf/src/viewer.js getPageByCoords, navigateToLink; pdf/src/document.js UpdatePagesTransform).
 */
const rememberPlace = (doc: ClickDocument, mouse: MousePosition): (() => MousePosition) => {
  const place = { X: mouse.X, Y: mouse.Y };
  // Eine eben eingefügte Seite hat bis zum nächsten Zeichnen keine Matrix, getPageByCoords stürzte ab.
  const isDrawn = doc.pagesTransform[doc.Viewer.endVisiblePage] !== undefined;
  const onPage = isDrawn ? doc.Viewer.getPageByCoords(place.X, place.Y) : null;
  return () => {
    const page = onPage && doc.pagesTransform[onPage.index];
    if (!page) return place;
    const { x, y } = page.invert.TransformPoint(onPage.x, onPage.y);
    return { X: x + doc.Viewer.x, Y: y + doc.Viewer.y };
  };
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
 * getPageFieldByMouse); deshalb behält jeder die Stelle auf der Seite, an der er sich angestellt hat,
 * auch wenn inzwischen gescrollt wurde. Die Koordinaten, die sich die Engine zum Klick gemerkt hat,
 * gelten dann nicht mehr; nur beim Abrufen nehmen OnMouseDown und OnMouseUp deshalb die der Maus.
 * Sonst bleiben sie, wie sie sind: Lädt die Schrift eines Felds noch, ruft die Engine den Klick später
 * mit seiner Stelle ab (document.js checkFieldFont), und die Maus kann dann woanders sein. Ohne
 * Verbindung verfällt er wie in der Engine: Er käme sonst irgendwann später, und bis dahin zeichnete
 * sie ohne Pause.
 */
export const keepDeferredClicks = (
  doc: ClickDocument,
  mouse: MousePosition,
  isDisconnected: () => boolean,
): void => {
  const waiting = doc.Viewer.onAfterPaintCallback;
  const { OnMouseDown, OnMouseUp } = doc;
  const engineClicks = { OnMouseDown, OnMouseUp };
  const clicksAtMouse: typeof engineClicks = {
    OnMouseDown: (_x, _y, event) => OnMouseDown.call(doc, mouse.X, mouse.Y, event),
    OnMouseUp: (_x, _y, event) => OnMouseUp.call(doc, mouse.X, mouse.Y, event),
  };
  /** Ruft etwas so ab, als stünde die Maus dort. */
  const runAt = ({ X, Y }: MousePosition, run: () => void): void => {
    const now = { X: mouse.X, Y: mouse.Y };
    Object.assign(mouse, { X, Y });
    Object.assign(doc, clicksAtMouse);
    try {
      run();
    } finally {
      Object.assign(mouse, now);
      Object.assign(doc, engineClicks);
    }
  };
  waiting.push = (...callbacks) => {
    const place = rememberPlace(doc, mouse);
    const placed = callbacks.map((callback) => () => runAt(place(), callback));
    return Array.prototype.push.apply(waiting, placed);
  };
  doc.Viewer.afterPaintCallbacks = () => {
    for (const callback of waiting.splice(0)) callback();
    if (isDisconnected()) waiting.length = 0;
  };
};
