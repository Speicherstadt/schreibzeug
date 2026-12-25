import type { CellEngineApi } from "./engine-types";

export const isCellOpen = (api: CellEngineApi): boolean => api.asc_getCellEditMode();

/**
 * Führt aus, was Zellen verschiebt, und übernimmt vorher, was in der offenen Zelle steht: Die Engine schließt sie dabei
 * nicht (cell/view/WorksheetView.js `changeWorksheet`), und ihr Text käme danach in die Zelle, die nachgerückt ist.
 * Bleibt sie offen, etwa mit einer falschen Formel, geschieht nichts.
 */
export const afterLeavingCell = (api: CellEngineApi, move: () => void): void => {
  if (api.asc_closeCellEditor() !== false) move();
};

/** Eine Zelle ist offen und verändert; `undoList` ist beim Öffnen leer (sdkjs cell/view/CellEditorView.js). */
export const hasOpenText = (api: CellEngineApi): boolean =>
  isCellOpen(api) && api.wb.cellEditor.undoList.length > 0;
