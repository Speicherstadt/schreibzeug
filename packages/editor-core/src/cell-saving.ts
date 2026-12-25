import type { CellEngineApi, CellWindow } from "./engine-types";
import { hasOpenText, isCellOpen } from "./open-cell";

/**
 * Ein offenes Feld, das das Speichern nicht schließen soll. Was darin getippt ist, steht noch nicht im
 * Dokument, und bis es verlassen ist, sendet die Engine nichts (cell/api.js _autoSaveInner). Sie nennt die
 * Tabelle so lange geändert (asc_isDocumentModified), auch wenn alles gespeichert ist.
 */
export type OpenInput = {
  isOpen: () => boolean;
  /** Ob darin Text steht, den keine Kopie hat. */
  hasText: () => boolean;
  /** Übernimmt ihn ins Dokument; geschrieben wird in derselben Zelle weiter. */
  takeIn: () => void;
  /** Der Stand des Dokuments: gleich, solange hier nichts geändert wird. */
  position: () => unknown;
  onChange: (listener: () => void) => void;
};

/**
 * Verlässt die Zelle wie die Engine vor ihrem eigenen Speichern (cell/api.js _prepareSave). Eine Formel, die
 * so nicht gilt, lässt sie offen; gemeldet wird das erst, wenn die Person sie verlässt.
 */
const closeQuietly = (api: CellEngineApi): boolean => {
  const { handlers } = api.wbModel.handlers;
  const onError = handlers.asc_onError;
  handlers.asc_onError = null;
  try {
    return api.asc_closeCellEditor() !== false && !isCellOpen(api);
  } finally {
    handlers.asc_onError = onError;
  }
};

/** Was die letzte Kopie aus der offenen Zelle übernommen hat, und ihr Zahlenformat von vorher. */
type Taken = { text: string; format: string };

const activeRange = (api: CellEngineApi) => {
  const { c1, r1 } = api.wb.cellEditor.options.bbox;
  return api.wb.getWorksheet().model.getRange3(r1, c1, r1, c1);
};

/**
 * Wird nach dem Speichern anders weitergeschrieben, gilt beim Verlassen wieder das Zahlenformat von vorher:
 * „10.1“ macht die Zelle zum Datum, und aus „10.123“ würde darin der 18.09.1927. Ein Schritt für „Rückgängig“.
 */
const keepFormat = (win: CellWindow, api: CellEngineApi, { text, format }: Taken): void => {
  const { cellEditor } = api.wb;
  const { History } = win.AscCommon;
  const { options } = cellEditor;
  const range = activeRange(api);
  const save = options.saveValueCallback;
  options.saveValueCallback = (...args) => {
    if (cellEditor.getText() === text || range.getNumFormatStr() === format) return save(...args);
    History.Create_NewPoint();
    History.StartTransaction();
    try {
      range.setNumFormat(format);
      return save(...args);
    } finally {
      History.EndTransaction();
    }
  };
};

export const openCell = (win: CellWindow, api: CellEngineApi): OpenInput => {
  const last: { taken: Taken | null } = { taken: null };
  api.asc_registerCallback("asc_onEditCell", () => {
    if (!api.wb.cellEditor.isOpened) last.taken = null;
  });
  /** Ob sich die Zelle jetzt verlassen und wieder öffnen lässt, ohne dass etwas verloren geht. */
  const canReopen = () =>
    // Während einer Unterbrechung verwürfe das Verlassen den Text (CellEditorView.js close).
    api.canUndoRedoByRestrictions() &&
    // Mitten in einer Eingabemethode bräche es sie ab.
    !api.wb.cellEditor.isStartCompositeInput() &&
    // Wer für eine Formel gerade Zellen auf einem anderen Blatt auswählt, spränge zurück.
    [-1, api.wb.wsActive].includes(api.wb.copyActiveSheet);

  return {
    isOpen: () => isCellOpen(api),
    hasText: () => hasOpenText(api) && api.wb.cellEditor.getText() !== last.taken?.text,
    takeIn: () => {
      const { cellEditor } = api.wb;
      // Sonst bleibt der Text offen und gilt weiter als nicht gespeichert.
      if (!hasOpenText(api) || !canReopen()) return;
      const text = cellEditor.getText();
      const taken = { text, format: last.taken?.format ?? activeRange(api).getNumFormatStr() };
      const { cursorPos, selectionBegin, selectionEnd, lastRangePos, lastRangeLength } = cellEditor;
      const { input, isTopLineActive: inFormulaBar } = cellEditor;
      const hasFocus = win.document.activeElement === input;
      if (!closeQuietly(api)) return;
      input.isFocused = inFormulaBar;
      const enter = new win.AscCommonExcel.CEditorEnterOptions();
      enter.focus = true;
      api.wb._onEditCell(enter);
      if (!isCellOpen(api)) return;
      // Beim Verlassen formt die Engine manches um: „1.1“ wird ein Datum, `=SUM(1` bekommt eine Klammer.
      if (cellEditor.getText() !== text) {
        cellEditor.selectAll();
        cellEditor._addChars(text);
      }
      cellEditor.setSelectionState({
        cursorPos,
        selectionBegin,
        selectionEnd,
        lastRangePos,
        lastRangeLength,
      });
      cellEditor._updateCursorPosition(true);
      cellEditor._updateCursor();
      // Beim Verlassen geht der Fokus aus der Formelleiste ans Blatt (cell-focus.ts).
      if (hasFocus) input.focus();
      keepFormat(win, api, taken);
      last.taken = taken;
    },
    position: () => {
      const { Points, Index } = win.AscCommon.History;
      return Points[Index];
    },
    onChange: (listener) => {
      // Die Engine meldet nach jeder Taste, ob sich in der Zelle etwas zurücknehmen lässt (_update).
      api.asc_registerCallback("asc_onCanUndoChanged", listener);
      // Sie sagt vor dem Ende, dass die Zelle verlassen ist (CellEditorView.js close).
      api.asc_registerCallback("asc_onEditCell", () => queueMicrotask(listener));
    },
  };
};
