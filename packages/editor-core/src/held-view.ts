/** cell/view/WorksheetView.js: wie weit das Blatt gerollt ist, in den Schritten, die `scroll…` nimmt. */
export type ScrolledSheet = {
  getFirstVisibleRowSmoothScroll(): number;
  getFirstVisibleColSmoothScroll(): number;
  scrollVertical(steps: number): void;
  scrollHorizontal(steps: number): void;
};

/** Nur die Tabelle hat ein `wb`. */
export type ScrolledApi = { wb?: { getWorksheet(): ScrolledSheet } };

/**
 * Merkt sich, wie weit das Blatt gerollt ist, und stellt es später wieder so. Was vor einem Klick getippt wurde,
 * rollt zu seiner Zelle zurück; der nachgereichte Klick träfe sonst an derselben Stelle eine andere Zelle.
 */
export const rememberView = (api: ScrolledApi): (() => void) => {
  const sheet = api.wb?.getWorksheet();
  if (!sheet) return () => {};
  const [row, column] = [sheet.getFirstVisibleRowSmoothScroll(), sheet.getFirstVisibleColSmoothScroll()];
  return () => {
    // Inzwischen kann ein anderes Blatt offen sein.
    if (api.wb?.getWorksheet() !== sheet) return;
    sheet.scrollVertical(row - sheet.getFirstVisibleRowSmoothScroll());
    sheet.scrollHorizontal(column - sheet.getFirstVisibleColSmoothScroll());
  };
};
