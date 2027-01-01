import type {
  CellContextMenuEvent,
  CellEngineApi,
  CellFindOptions,
  CellWindow,
  ClipboardWindow,
  EngineSheetPlace,
} from "./engine-types";
import { afterHeldInput, hasHeldInput } from "./held-commands";
import { isCellOpen } from "./open-cell";
import type { SearchCommands } from "./search";
import { type ContextMenuRequest, clampZoom, clipboardOf, type ViewCommands } from "./view";

/** The zoom steps the spreadsheet goes through with "Vergrößern" and "Verkleinern". */
const ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 200, 300, 400, 500];

const currentPercent = (api: CellEngineApi) => Math.round(api.asc_getZoom() * 100);

/**
 * Clipboard and zoom of the spreadsheet (cell/api.js asc_Copy, asc_Cut, asc_Paste; asc_getZoom and
 * asc_setZoom take a factor, 1 for 100 %). A sheet has no page to fit.
 */
export const createCellViewCommands = (api: CellEngineApi, win: ClipboardWindow): ViewCommands => ({
  clipboard: clipboardOf(
    win,
    { copy: () => api.asc_Copy(), cut: () => api.asc_Cut(), paste: () => api.asc_Paste() },
    api,
  ),
  zoomIn: () => {
    const now = currentPercent(api);
    api.asc_setZoom((ZOOM_STEPS.find((step) => step > now) ?? now) / 100);
  },
  zoomOut: () => {
    const now = currentPercent(api);
    api.asc_setZoom(([...ZOOM_STEPS].reverse().find((step) => step < now) ?? now) / 100);
  },
  setZoom: (percent) => api.asc_setZoom(clampZoom(percent) / 100),
  fitWidth: null,
  fitPage: null,
});

/**
 * Sucht, während eine Zelle offen bleiben muss (cell-entry.ts): zählt und markiert die Treffer und rollt zum nächsten,
 * ohne die Auswahl zu bewegen. Sonst stünde sie beim Treffer, und was man dann tippt, käme trotzdem in die offene
 * Zelle. Wie cell/api.js `asc_findText`, nur ohne `SelectSearchElement`; das Rollen steckt dort in der Auswahl.
 */
const findBesideOpenCell = (
  { wb }: CellEngineApi,
  win: Pick<CellWindow, "Asc">,
  options: CellFindOptions,
  forward: boolean,
): number => {
  const engine = wb.Search(options);
  const id = wb.GetSearchElementId(forward);
  const match = id === null ? undefined : engine.Elements[id];
  if (id === null || !match) return engine.Count;
  engine.SetCurrent(id);
  const { col, row } = match;
  wb.getWorksheet()._scrollToRange(new win.Asc.Range(col, row, col, row));
  // Das Eingabefeld liegt über seiner Zelle und muss mit.
  wb.cellEditor.move();
  return engine.Count;
};

/**
 * Verlässt eine offene Zelle und bleibt beim Treffer. Beim Ersetzen verließe die Engine sie selbst, vergäße dabei mit
 * der Auswahl den Treffer und ersetzte nichts (cell/view/WorkbookView.js `replaceCellText`, `ResetCurrent`).
 */
const leaveCellForMatch = (api: CellEngineApi): void => {
  if (!isCellOpen(api)) return;
  const id = api.wb.SearchEngine.GetCurrent();
  if (api.asc_closeCellEditor() !== false) api.wb.SelectSearchElement(id);
};

/**
 * Find and replace in the active sheet with an `asc_CFindOptions`, filled as web-apps does
 * (spreadsheeteditor main controller/Search.js onQuerySearch, onQueryReplace). "Whole words" is
 * "whole cell" here, the closest the spreadsheet offers. The cell being typed into is closed first, if it can be.
 * Matches are marked while the bar is open and unmarked when it closes, as web-apps does
 * (`asc_selectSearchingResults`); the spreadsheet's `asc_endFindText` fails in this build
 * (cell/api.js calls a `_cleanFindResults` WorkbookView.js does not have).
 */
export const createCellSearchCommands = (
  api: CellEngineApi,
  win: Pick<CellWindow, "Asc">,
  noMatches: () => void,
): SearchCommands => {
  const optionsFor = (text: string, matchCase: boolean, wholeCell: boolean): CellFindOptions => {
    const options = new win.Asc.asc_CFindOptions();
    options.asc_setFindWhat(text);
    options.asc_setIsMatchCase(matchCase);
    options.asc_setIsWholeCell(wholeCell);
    options.asc_setLookIn(win.Asc.c_oAscFindLookIn.Value);
    return options;
  };
  const replaceWith = (
    text: string,
    matchCase: boolean,
    wholeCell: boolean,
    replacement: string,
    all: boolean,
  ) => {
    const options = optionsFor(text, matchCase, wholeCell);
    options.asc_setReplaceWith(replacement);
    options.asc_setIsReplaceAll(all);
    api.asc_replaceText(options);
  };
  const find: SearchCommands["find"] = (query, forward) => {
    const { text, matchCase, wholeWords } = query;
    if (!text) {
      noMatches();
      return 0;
    }
    if (hasHeldInput(api)) {
      // Wie viele Treffer es gibt, meldet die Engine dann mit asc_onSetSearchCurrent.
      afterHeldInput(api, () => find(query, forward));
      return 0;
    }
    const isLeft = api.asc_closeCellEditor() !== false;
    api.asc_selectSearchingResults(true);
    const options = optionsFor(text, matchCase, wholeWords);
    options.asc_setScanForward(forward);
    const total = isLeft ? (api.asc_findText(options) ?? 0) : findBesideOpenCell(api, win, options, forward);
    if (total === 0) noMatches();
    return total;
  };
  return {
    find,
    replace: ({ text, matchCase, wholeWords }, replacement) => {
      if (!text) return false;
      afterHeldInput(api, () => {
        leaveCellForMatch(api);
        replaceWith(text, matchCase, wholeWords, replacement, false);
      });
      return true;
    },
    replaceAll: ({ text, matchCase, wholeWords }, replacement) => {
      if (text) replaceWith(text, matchCase, wholeWords, replacement, true);
    },
    end: () => {
      api.asc_selectSearchingResults(false);
      noMatches();
    },
  };
};

/**
 * A right click in the grid: the spreadsheet hands over the mouse event itself
 * (cell/view/WorkbookView.js onContextMenu), whose point is already in the frame's coordinates,
 * as web-apps reads it (spreadsheeteditor DocumentHolder.js showPopupMenu, event.pageX). Bei der
 * Menütaste ist es das Tastenereignis, und das hat keinen Punkt (cell/view/EventsController.js).
 */
export const toCellContextMenuRequest = (event: CellContextMenuEvent): ContextMenuRequest | null =>
  event?.clientX === undefined || event.clientY === undefined
    ? null
    : { x: event.clientX, y: event.clientY, area: "body" };

/**
 * Der Ort eines Objekts, in Gerätepixeln: Die Engine zieht das Rollen auch bei einem Objekt in fixierten
 * Zeilen oder Spalten ab (common/Charts/DrawingObjects.js getScreenPosition), das aber stehen bleibt. Auf einem
 * Blatt von rechts nach links stehen die fixierten Spalten rechts; dort bleibt es beim Ort der Engine.
 */
const withoutFrozenScroll = (sheet: EngineSheetPlace, x: number, y: number): [x: number, y: number] => {
  const { offsetX, offsetY } = sheet.getFrozenPaneOffset();
  const scroll = sheet.objectRender.getScrollOffset();
  const [left, top] = [x - scroll.getX(), y - scroll.getY()];
  return [
    offsetX > 0 && left < offsetX && !sheet.getRightToLeft() ? sheet.cellsLeft + left : x,
    offsetY > 0 && top < offsetY ? sheet.cellsTop + top : y,
  ];
};

/**
 * Das Kontextmenü mit der Tastatur: unter der aktiven Zelle, bei einem gewählten Bild oder Diagramm an
 * ihm, und in der Mitte des Gitters, wenn beides nicht zu sehen ist (cell/api.js asc_getActiveCellCoord,
 * ab der Ecke des Gitters). Ein Objekt kommt als Punkt ohne Größe und in Gerätepixeln
 * (common/Charts/DrawingObjects.js getScreenPosition), eine Zelle in CSS-Pixeln (WorksheetView.js
 * getCellCoord).
 */
export const cellContextMenuAt = (
  api: Pick<CellEngineApi, "asc_getActiveCellCoord"> & { wb: { getWorksheet(): EngineSheetPlace } },
  grid: Pick<DOMRect, "left" | "top" | "width" | "height">,
  pixelRatio: number,
): ContextMenuRequest => {
  const rect = api.asc_getActiveCellCoord();
  const [width, height] = [rect.asc_getWidth(), rect.asc_getHeight()];
  const isObject = width === 0 && height === 0;
  const corner: [number, number] = [rect.asc_getX(), rect.asc_getY()];
  const place = isObject ? withoutFrozenScroll(api.wb.getWorksheet(), ...corner) : corner;
  const [x, y] = place.map((value) => (isObject ? value / pixelRatio : value)) as typeof corner;
  const seen = x + width >= 0 && y + height >= 0 && x <= grid.width && y <= grid.height;
  return {
    x: grid.left + (seen ? x : grid.width / 2),
    y: grid.top + (seen ? y + height : grid.height / 2),
    area: "body",
  };
};

/**
 * The active sheet as drawing commands for a PDF, as cell/api.js `_downloadAs` makes them for a
 * PDF: the pages it would print (WorkbookView.js calcPagesPrint) drawn by the PDF printer
 * (printSheets).
 */
export const cellPrintCommands = (api: CellEngineApi): Uint8Array => {
  const pages = api.wb.calcPagesPrint();
  return api.wb.printSheets(pages, null).DocumentRenderer.Memory.GetData();
};

/**
 * The active sheet's values as its cells show them, row by row over the used range (ApiRange.GetText
 * in cell/apiBuilder.js: a single cell's value alone, more cells as rows): what a CSV file holds.
 */
export const sheetText = (api: CellEngineApi): string[][] => {
  const text = api.getJsApi().GetActiveSheet().GetUsedRange().GetText();
  return typeof text === "string" ? [[text]] : text;
};
