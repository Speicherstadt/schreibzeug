import type { CellEngineApi } from "./engine-types";

export const isCellOpen = (api: CellEngineApi): boolean => api.asc_getCellEditMode();

/** Eine Zelle ist offen und verändert; `undoList` ist beim Öffnen leer (sdkjs cell/view/CellEditorView.js). */
export const hasOpenText = (api: CellEngineApi): boolean =>
  isCellOpen(api) && api.wb.cellEditor.undoList.length > 0;
