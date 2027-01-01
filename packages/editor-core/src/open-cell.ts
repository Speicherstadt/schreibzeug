import type { CellEngineApi } from "./engine-types";
import { afterHeldInput } from "./held-commands";

export const isCellOpen = (api: CellEngineApi): boolean => api.asc_getCellEditMode();

/**
 * Führt aus, was Zellen verschiebt. Vorher kommt an die Reihe, was noch auf seine Schrift wartet (held-commands.ts), und
 * dann übernimmt es, was in der offenen Zelle steht: Die Engine schließt sie dabei nicht (cell/view/WorksheetView.js
 * `changeWorksheet`), und ihr Text käme danach in die Zelle, die nachgerückt ist. Bleibt sie offen, etwa mit einer
 * falschen Formel, geschieht nichts.
 */
export const afterLeavingCell = (api: CellEngineApi, move: () => void): void =>
  afterHeldInput(api, () => {
    if (api.asc_closeCellEditor() !== false) move();
  });

/** Eine Zelle ist offen und verändert; `undoList` ist beim Öffnen leer (sdkjs cell/view/CellEditorView.js). */
export const hasOpenText = (api: CellEngineApi): boolean =>
  isCellOpen(api) && api.wb.cellEditor.undoList.length > 0;
