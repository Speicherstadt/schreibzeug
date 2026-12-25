/** pdf/src/viewer.js `CHtmlPage`: der Zoom, bei dem die Seiten in die Breite oder ganz in den Rahmen passen. */
export type FittingZoom = {
  calculateZoomToWidth(): number;
  calculateZoomToHeight(): number;
};

export type ResizeOptions = {
  /** Nur der Platz um das Dokument hat sich geändert, nicht das Fenster: Die Stelle bleibt stehen. */
  keepPlace?: boolean | undefined;
};

/** Kleiner passt die Engine auch Textdokumente nicht ein (word/Drawing/HtmlPage.js zoom_FitToPage). */
const SMALLEST_ZOOM = 0.05;

/**
 * Hält den eingepassten Zoom über null. Die Engine zieht vom Rahmen 40 px Rand ab; in einem schmalen,
 * etwa am Handy neben den Kommentaren, bliebe null oder weniger, und das Zeichnen von Formularfeldern
 * und Notizen auf einer Seite ohne Größe wirft einen Fehler (`blitPageToCtx`), an dem der ganze Editor
 * hing (#433). Der Zoom gilt bis zum nächsten `resize`, mit mehr Platz passt die Seite dann wieder.
 */
export const keepPagesVisible = (viewer: FittingZoom): void => {
  for (const name of ["calculateZoomToWidth", "calculateZoomToHeight"] as const) {
    const calculate = viewer[name].bind(viewer);
    viewer[name] = () => Math.max(calculate(), SMALLEST_ZOOM);
  }
};

/** pdf/src/viewer.js `CHtmlPage`: wie weit das PDF gerollt ist, und in welchem Zoom. */
export type PlaceInPdf = {
  readonly zoom: number;
  readonly scrollY: number;
  readonly scrollMaxY: number;
  m_oScrollVerApi: { scrollToY(y: number): void };
};

/** pdf/api.js: was `resizePdf` von der Engine braucht. */
export type ResizeApi = {
  Resize(): void;
  getDocumentRenderer(): FittingZoom & PlaceInPdf;
  /** word/Drawing/HtmlPage.js: der kleinste Zoom, den die Engine gemeldet hat, in Prozent. */
  WordControl: { m_nZoomValueMin: number };
};

/**
 * Passt das PDF an den Rahmen an und lässt „Verkleinern“ bei der ganzen Seite enden. Unter 50 % springt
 * es auf den kleinsten je gemeldeten Zoom (word/Drawing/HtmlPage.js `zoom_Out`), nach den Kommentaren am
 * Handy also auf 5 %. Bei Textdokumenten vergisst die Engine ihn beim Anpassen (dort `OnResize`), beim
 * PDF nicht (pdf/api.js `Resize`).
 *
 * Am Handy rückt die Engine die Stelle um die halbe Änderung der Höhe weiter (pdf/src/viewer.js `resize`,
 * `shiftY`), gedacht fürs Drehen. Mit `keepPlace` nimmt es das zurück, solange der Zoom gleich bleibt.
 */
export const resizePdf = (api: ResizeApi, { keepPlace }: ResizeOptions = {}): void => {
  const viewer = api.getDocumentRenderer();
  const { zoom, scrollY } = viewer;
  api.Resize();
  if (keepPlace && viewer.zoom === zoom && viewer.scrollY !== scrollY)
    viewer.m_oScrollVerApi.scrollToY(Math.min(scrollY, viewer.scrollMaxY));
  api.WordControl.m_nZoomValueMin = Math.round(viewer.calculateZoomToHeight() * 100);
};
