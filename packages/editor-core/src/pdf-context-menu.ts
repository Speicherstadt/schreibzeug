import type { PdfEngineApi, PdfWindow } from "./pdf-types";

/** Ein Punkt im Fenster des Frames. */
type Point = { x: number; y: number };

/** So weit neben der Ecke der gewählten Vorschau geht das Menü auf. */
const THUMBNAIL_INSET = 20;

/** Die Ecke der gewählten Seite in der Vorschau, die auf dem Bildschirm in Gerätepixeln rechnet. */
const thumbnailCorner = (win: PdfWindow, api: PdfEngineApi): Point => {
  const { thumbnails } = api.getPDFDoc().Viewer;
  const list = win.document.getElementById("thumbnails-list")?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const page = thumbnails?.getDrawingPage(thumbnails.getSelectedPages().at(-1) ?? api.getCurrentPage());
  if (!thumbnails || !page) return { x: list.left, y: list.top };
  const { retinaPixelRatio: ratio } = win.AscCommon.AscBrowser;
  return {
    x: list.left + page.pageRect.x / ratio,
    y: list.top + Math.max(0, page.pageRect.y - thumbnails.scrollY) / ratio,
  };
};

/**
 * Wo auf den Seiten gearbeitet wird, ab der Ecke der Ansicht: unter dem Feld oder der Anmerkung, in die
 * geklickt wurde, sonst am Ende des markierten Texts.
 */
const workedAt = (win: PdfWindow, api: PdfEngineApi): Point | null => {
  const onPage = (x: number, y: number, page: number): Point => {
    const { X, Y } = win.AscPDF.GetGlobalCoordsByPageCoords(x, y, page);
    return { x: X, y: Y };
  };
  const { activeForm, mouseDownAnnot, Viewer } = api.getPDFDoc();
  const active = activeForm ?? mouseDownAnnot;
  if (active) {
    const [left, , , bottom] = active.GetRect();
    return onPage(left, bottom, active.GetPage());
  }
  const marked = Viewer.file.isSelectionUse() ? Viewer.file.getSelectionQuads().at(-1) : undefined;
  const last = marked?.quads.at(-1);
  // Je Zeile acht Zahlen: oben links, oben rechts, unten links, unten rechts (pdf/src/file.js).
  return marked && last ? onPage(last[6], last[7], marked.page) : null;
};

/**
 * Öffnet das Kontextmenü mit der Tastatur. Die Engine kennt im PDF nur den Rechtsklick
 * (pdf/src/viewer.js, thumbnails.js) und meldet hier dasselbe, mit einem Punkt, an dem gearbeitet wird:
 * an der gewählten Seite, wenn zuletzt in die Vorschau geklickt wurde, sonst auf den Seiten. Gibt es dort
 * keinen, oder ist er gerade nicht zu sehen, ist es die Mitte der Ansicht.
 */
export const openPdfContextMenu = (win: PdfWindow, api: PdfEngineApi): void => {
  const { Common, Thumbnails } = win.Asc.c_oAscPdfContextMenuTypes;
  const view = win.document.getElementById("editor_sdk")?.getBoundingClientRect() ?? new DOMRect();
  if (api.getPDFDoc().Viewer.thumbnails?.isInFocus) {
    const corner = thumbnailCorner(win, api);
    const X_abs = corner.x - view.left + THUMBNAIL_INSET;
    api.sync_ContextMenuCallback({ Type: Thumbnails, X_abs, Y_abs: corner.y - view.top + THUMBNAIL_INSET });
    return;
  }
  const at = workedAt(win, api);
  const seen = at !== null && at.x >= 0 && at.y >= 0 && at.x <= view.width && at.y <= view.height;
  const { x, y } = seen ? at : { x: view.width / 2, y: view.height / 2 };
  api.sync_ContextMenuCallback({ Type: Common, X_abs: x, Y_abs: y });
};
