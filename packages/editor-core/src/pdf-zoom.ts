/** pdf/src/viewer.js `CHtmlPage`: der Zoom, bei dem die Seiten in die Breite oder ganz in den Rahmen passen. */
export type FittingZoom = {
  calculateZoomToWidth(): number;
  calculateZoomToHeight(): number;
};

/** So klein zeichnet die Engine eine Seite höchstens; mehr Platz gibt es in dem Moment nicht. */
const SMALLEST_ZOOM = 0.05;

/**
 * Hält den eingepassten Zoom über null. Die Engine zieht vom Rahmen 40 px Rand ab; in einem schmalen,
 * etwa am Handy neben den Kommentaren, bliebe null oder weniger, und das Zeichnen einer Seite ohne Größe
 * wirft einen Fehler (`blitPageToCtx`), an dem der ganze Editor hing (#433). Der Zoom gilt bis zum
 * nächsten `resize`, mit mehr Platz passt die Seite dann wieder.
 */
export const keepPagesVisible = (viewer: FittingZoom): void => {
  for (const name of ["calculateZoomToWidth", "calculateZoomToHeight"] as const) {
    const calculate = viewer[name].bind(viewer);
    viewer[name] = () => Math.max(calculate(), SMALLEST_ZOOM);
  }
};
