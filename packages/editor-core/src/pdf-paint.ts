import type { MousePosition, PdfDocument, PdfViewer } from "./pdf-types";

type ClickDocument = Pick<PdfDocument, "pagesTransform" | "OnMouseDown" | "OnMouseUp"> & {
  Viewer: Pick<
    PdfViewer,
    "x" | "y" | "endVisiblePage" | "getPageByCoords" | "afterPaintCallbacks" | "onAfterPaintCallback"
  >;
};

/** Führt etwas so aus, als stünde die Maus dort. */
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
 * gelten dann nicht mehr; sie sind immer die der Maus (viewer.js onMouseDown, onMouseUp). Ohne
 * Verbindung verfällt er wie in der Engine: Er käme sonst irgendwann später, und bis dahin zeichnete
 * sie ohne Pause.
 */
export const keepDeferredClicks = (
  doc: ClickDocument,
  mouse: MousePosition,
  isDisconnected: () => boolean,
): void => {
  const waiting = doc.Viewer.onAfterPaintCallback;
  const down = doc.OnMouseDown.bind(doc);
  const up = doc.OnMouseUp.bind(doc);
  doc.OnMouseDown = (_x, _y, event) => down(mouse.X, mouse.Y, event);
  doc.OnMouseUp = (_x, _y, event) => up(mouse.X, mouse.Y, event);
  waiting.push = (...callbacks) => {
    const place = rememberPlace(doc, mouse);
    const placed = callbacks.map((callback) => () => withMouseAt(mouse, place(), callback));
    return Array.prototype.push.apply(waiting, placed);
  };
  doc.Viewer.afterPaintCallbacks = () => {
    for (const callback of waiting.splice(0)) callback();
    if (isDisconnected()) waiting.length = 0;
  };
};
