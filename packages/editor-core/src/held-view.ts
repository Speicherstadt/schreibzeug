/** cell/view/WorksheetView.js: wie weit das Blatt gerollt ist, in den Schritten, die `scroll` nimmt. */
export type ScrolledSheet = {
  getFirstVisibleRowSmoothScroll(): number;
  getFirstVisibleColSmoothScroll(): number;
};

/** cell/view/EventsController.js: rollt Blatt und Bildlaufleisten zusammen, auch die Engine selbst zu einer Zelle hin. */
export type SheetScroller = { scroll(steps: { row: number; col: number }): void };

/** Nur die Tabelle hat ein `wb`. */
export type ScrolledApi = { wb?: { getWorksheet(): ScrolledSheet; controller: SheetScroller } };

/**
 * Merkt sich, wie weit das Blatt gerollt ist, und stellt es später wieder so. Was vor einem Klick getippt wurde,
 * rollt zu seiner Zelle zurück; der nachgereichte Klick träfe sonst an derselben Stelle eine andere Zelle.
 */
export const rememberView = (api: ScrolledApi): (() => void) => {
  const sheet = api.wb?.getWorksheet();
  if (!sheet) return () => {};
  const [row, col] = [sheet.getFirstVisibleRowSmoothScroll(), sheet.getFirstVisibleColSmoothScroll()];
  return () => {
    // Inzwischen kann ein anderes Blatt offen sein.
    if (api.wb?.getWorksheet() !== sheet) return;
    // Am Blatt selbst gerollt, blieben die Bildlaufleisten stehen, und das nächste Rollen spränge dorthin zurück.
    api.wb.controller.scroll({
      row: row - sheet.getFirstVisibleRowSmoothScroll(),
      col: col - sheet.getFirstVisibleColSmoothScroll(),
    });
  };
};
