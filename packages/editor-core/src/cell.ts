import { type ChartCommands, createChartCommands } from "./cell-chart";
import {
  type CellCommands,
  createCellCommands,
  createSheetCommands,
  type SheetCommands,
} from "./cell-commands";
import {
  createDataCommands,
  type DataCommands,
  type FilterRequest,
  readSheetData,
  toFilterRequest,
} from "./cell-data";
import { keepEntryWhileDisconnected } from "./cell-entry";
import { FORMULA_INPUT_ID, lockFormulaBarWhileViewing, NAME_BOX_ID, returnFocusToSheet } from "./cell-focus";
import { keepWaitingForFonts } from "./cell-fonts";
import { readCellFormat } from "./cell-format";
import { createLockCells, type LockCells } from "./cell-lock";
import { createPivotCommands, type PivotCommands } from "./cell-pivot";
import { createRuleCommands, type RuleCommands } from "./cell-rules";
import { openCell } from "./cell-saving";
import { initialSheetState, reduceSheetState, type SheetEvent, type SheetState } from "./cell-state";
import { keepBarCursor, keepWholeCharacters } from "./cell-text";
import {
  cellContextMenuAt,
  cellPrintCommands,
  createCellSearchCommands,
  createCellViewCommands,
  sheetText,
  toCellContextMenuRequest,
} from "./cell-view";
import { createEngineColor } from "./colors";
import { type CellCommentWindow, mergeCellCommentChanges } from "./comment-changes";
import { joinCommentsOnSameCell, type SameCellWindow } from "./comment-same-cell";
import { cellCommentEvents, commentEvents } from "./comment-state";
import { waitForUnlock } from "./comment-wait";
import { type CommentCommands, cellCommentApi, commentOfCell, createCommentCommands } from "./comments";
import type { CoreEvent } from "./core-state";
import {
  EDITOR_FORMAT,
  type EditorBinding,
  type OpenedDocument,
  type OpenOptions,
  openDocument,
} from "./document";
import { beforeOpening, withoutCustomFunctions } from "./document-scripts";
import { textsOf } from "./engine-texts";
import type { CellEngineApi, CellEventArgs, CellWindow, EngineWindow } from "./engine-types";
import { uniqueSorted } from "./events";
import { skipFontsForMeasuring } from "./fallback-fonts";
import { afterHeldInput, hasHeldInput } from "./held-commands";
import { holdInput } from "./held-input";
import { refuseLockedUndo } from "./locked-undo";
import { isCellOpen } from "./open-cell";
import { mobileConfig } from "./paint-loop";
import { takeBackRefusedCells } from "./refused-cell";
import type { SearchCommands } from "./search";
import { restCellShortcuts } from "./shortcuts";
import type { Comment } from "./state";
import {
  type ContextMenuListener,
  type ContextMenuRequest,
  createListeners,
  onContextMenuKey,
  type ViewCommands,
} from "./view";
import { fontRenderingMode } from "./word";

export type SheetEditor = OpenedDocument<SheetState> & {
  commands: CellCommands;
  /** Comments on cells; a new one goes on the active cell. */
  comments: CommentCommands;
  sheets: SheetCommands;
  /** Sorting, filters and frozen panes. */
  data: DataCommands;
  charts: ChartCommands;
  /** Dropdown lists and quick conditional formats. */
  rules: RuleCommands;
  /** Pivot tables: make one, arrange its fields, read its source again. */
  pivots: PivotCommands;
  view: ViewCommands;
  search: SearchCommands;
  onContextMenu: (listener: ContextMenuListener) => () => void;
  /** A click on a column's filter button: show its values (cell-data.ts). */
  onFilter: (listener: (request: FilterRequest) => void) => () => void;
  /** „Rückgängig“ nahm nichts zurück, weil jemand anderes in einer der Zellen schreibt (locked-undo.ts). */
  onUndoRefused: (listener: () => void) => () => void;
  lockCells: LockCells;
  /** Ob eine Kopie jetzt nur weniger hätte als die neueste Version: Das Autosave wartet dann. */
  copyLacks: () => boolean;
};

/** German regional format: decimal comma, "." between thousands, ";" between function arguments. */
const GERMAN_LCID = 0x0407;

/** The element around the grid's canvas, where filter buttons are measured from (cell/view). */
const GRID_ID = "ws-canvas-outer";
/** When to read the frozen panes again after freezing waits for its lock (cell-data.ts). */
const DATA_REFRESH_DELAYS = [50, 500];

const readSheets = (api: CellEngineApi): SheetEvent => {
  const count = api.asc_getWorksheetsCount();
  const sheets = Array.from({ length: count }, (_, index) => ({
    id: api.asc_getWorksheetId(index),
    name: api.asc_getWorksheetName(index),
    hidden: api.asc_isWorksheetHidden(index),
  }));
  return { type: "sheets", sheets, active: api.asc_getActiveWorksheetIndex() };
};

/**
 * On open the engine unregisters a callback of its own for asc_onSelectionChanged (cell/api.js,
 * "Toggle chart elements") before registering it. Its handler list deletes the whole event when it
 * holds a single function rather than a list (cell/view/HandlerList.js remove), which would take our
 * callback with it. A first, empty callback makes it a list, from which only the engine's is removed.
 */
const keepSelectionCallbacks = (api: CellEngineApi) =>
  api.asc_registerCallback("asc_onSelectionChanged", () => {});

/**
 * The name box beside the formula bar: shows the selection's reference and jumps to one typed in
 * (cell/api.js asc_findCell), as the desktop editor's name box does.
 */
const connectNameBox = (win: CellWindow, api: CellEngineApi) => {
  const box = win.document.getElementById(NAME_BOX_ID) as HTMLInputElement | null;
  const jump = (field: HTMLInputElement, reference: string) => {
    // Während eine Zelle bearbeitet wird, springt die Engine nicht (cell/api.js asc_findCell). Nimmt sie eine
    // falsche Formel nicht an, geht es in der Leiste weiter.
    if (api.asc_closeCellEditor() === false) {
      win.document.getElementById(FORMULA_INPUT_ID)?.focus();
      return;
    }
    // Das Blatt von vor dem Sprung: Ein Name kann nur dort gelten.
    const sheet = api.wb.getWorksheet().model;
    api.asc_findCell(reference);
    // Ein vertippter Bezug bleibt zum Ändern stehen: Im Blatt überschriebe die nächste Eingabe die Zelle, die noch
    // ausgewählt ist. Gefragt wird nach dem Sprung, weil die Engine aus einem neuen Namen einen Bereich macht
    // (cell/view/WorksheetView.js findCell).
    if (!win.AscCommonExcel.getRangeByRef(reference, sheet, true, true).length) {
      // Kam erst noch Getipptes an die Reihe, steht dort inzwischen wieder die Zelle.
      field.value = reference;
      field.focus();
      field.select();
      return;
    }
    // Back to the grid, so typing goes into the cell that was jumped to.
    api.getFocusElement().focus();
  };
  box?.addEventListener("keydown", (event) => {
    const reference = box.value.trim();
    if (event.key !== "Enter" || !reference) return;
    event.preventDefault();
    // Wartet noch etwas, wartet auch, was jetzt getippt wird; das geht nur im Eingabefeld der Engine.
    if (hasHeldInput(api)) api.getFocusElement().focus();
    afterHeldInput(api, () => jump(box, reference));
  });
  return (reference: string) => {
    if (box && win.document.activeElement !== box) box.value = reference;
  };
};

/**
 * Erledigte Kommentare markiert die Engine in ihren Zellen nicht, und zu dem, was sie nicht markiert,
 * springt sie auch nicht (cell/model/CellComment.js selectComment, _checkHidden). Für den Sprung zeigt
 * sie sie kurz. Nur für sie: `asc_showComments` zeichnet das Blatt neu, und die Zelle, die
 * `selectComment` eingefärbt hat, verlöre ihre Farbe (cell/view/WorkbookView.js showComments).
 */
const selectingResolved = (
  api: Pick<CellEngineApi, "asc_showComments">,
  getComments: () => Comment[],
  commands: CommentCommands,
): CommentCommands => ({
  ...commands,
  select: (id) => {
    if (!getComments().find((comment) => comment.id === id)?.resolved) return commands.select(id);
    api.asc_showComments(true);
    commands.select(id);
    api.asc_showComments(false);
  },
});

/** Hält Blätter, aktive Zelle und Daten der Auswahl im Store aktuell; gibt zurück, was die Daten neu liest. */
const followSheets = ({
  win,
  api,
  dispatch,
}: {
  win: CellWindow;
  api: CellEngineApi;
  dispatch: (event: SheetEvent | CoreEvent) => void;
}): (() => void) => {
  const refreshData = () =>
    dispatch({ type: "data", value: readSheetData(api, api.asc_getCellInfo(), win.Asc) });
  api.asc_registerCallback("asc_onSelectionChanged", (info) =>
    dispatch({ type: "data", value: readSheetData(api, info, win.Asc) }),
  );
  const refreshSheets = () => {
    dispatch(readSheets(api));
    refreshData();
  };
  api.asc_registerCallback("asc_onSheetsChanged", refreshSheets);
  api.asc_registerCallback("asc_onActiveSheetChanged", refreshSheets);
  // The tabs and the active cell as the document opens; the events above follow the changes.
  api.asc_registerCallback("asc_onDocumentContentReady", () => {
    refreshSheets();
    dispatch({
      type: "cell",
      value: readCellFormat(api.asc_getCellInfo(), win.AscCommon, win.Asc.c_oAscMergeOptions),
    });
  });
  return refreshData;
};

/**
 * The spreadsheet editor (cell/api.js) on top of the shared opening flow (document.ts). Callbacks
 * registered with this engine must be plain functions: its handler list calls only what
 * `asc_typeOf` calls "function", which leaves out async functions (cell/view/HandlerList.js).
 */
const cellBinding: EditorBinding<
  CellWindow,
  CellEventArgs,
  CellEngineApi,
  SheetState,
  SheetEvent,
  Pick<
    SheetEditor,
    | "commands"
    | "comments"
    | "sheets"
    | "data"
    | "charts"
    | "rules"
    | "pivots"
    | "view"
    | "search"
    | "onContextMenu"
    | "onFilter"
    | "onUndoRefused"
    | "lockCells"
    | "copyLacks"
  >
> = {
  format: EDITOR_FORMAT.cell,
  createApi: (win, options) => {
    // The same options as web-apps (spreadsheeteditor/mobile Main.jsx), with our formula bar.
    const api = new win.Asc.spreadsheet_api({
      "id-view": "editor_sdk",
      "id-input": FORMULA_INPUT_ID,
      translate: textsOf(options).translate,
      ...mobileConfig(options),
    });
    api.asc_setFontRenderingMode(fontRenderingMode(win.devicePixelRatio));
    // Stored until the full API has loaded (cell/api.js asc_setLocale, tmpLCID).
    api.asc_setLocale(GERMAN_LCID);
    keepSelectionCallbacks(api);
    return beforeOpening(withoutCustomFunctions(api), () => {
      skipFontsForMeasuring(win);
      const commentWindow = win as CellWindow & CellCommentWindow & SameCellWindow;
      mergeCellCommentChanges(commentWindow, api);
      joinCommentsOnSameCell(commentWindow);
    });
  },
  initialState: initialSheetState,
  reduce: reduceSheetState,
  events: (win) => ({
    ...commentEvents(),
    ...cellCommentEvents(),
    asc_onSelectionChanged: (info) => ({
      type: "cell",
      value: readCellFormat(info, win.AscCommon, win.Asc.c_oAscMergeOptions),
    }),
    asc_onCanUndoChanged: (value) => ({ type: "canUndo", value: Boolean(value) }),
    asc_onCanRedoChanged: (value) => ({ type: "canRedo", value: Boolean(value) }),
    asc_onInitEditorFonts: (fonts) => ({
      type: "fonts",
      value: uniqueSorted(fonts.map((font) => font.asc_getFontName())),
    }),
    asc_onZoomChanged: (zoom) =>
      Number.isFinite(zoom) ? { type: "zoom", value: Math.round(zoom * 100) } : null,
    asc_onSetSearchCurrent: (current, total) => ({ type: "searchCurrent", current, total }),
    asc_onRenameCellTextEnd: (_found, replaced) => ({ type: "replaced", count: replaced }),
  }),
  setup: ({ win, api, store, dispatch, options }) => {
    const showReference = connectNameBox(win, api);
    returnFocusToSheet(win, api, options.phone === true);
    lockFormulaBarWhileViewing(win, api);
    const stayInCell = keepEntryWhileDisconnected(win, api);
    api.asc_registerCallback("asc_onSelectionNameChanged", (name) => {
      const reference = typeof name === "string" ? name : name.asc_getName();
      showReference(reference);
      dispatch({ type: "reference", value: reference });
    });
    const undoRefused = createListeners<void>();
    api.asc_registerCallback("asc_onDocumentContentReady", () => {
      takeBackRefusedCells(api.wb, win.AscCommon.History);
      refuseLockedUndo(win, undoRefused.emit);
    });
    const refreshData = followSheets({ win, api, dispatch });
    const gridCorner = () =>
      win.document.getElementById(GRID_ID)?.getBoundingClientRect() ?? {
        left: 0,
        top: 0,
        width: 0,
        height: 0,
      };
    const filter = createListeners<FilterRequest>();
    api.asc_registerCallback("asc_onSetAFDialog", (config) => {
      filter.emit(toFilterRequest(config, api, win.Asc, gridCorner()));
    });
    const contextMenu = createListeners<ContextMenuRequest>();
    const menuAtCell = () => cellContextMenuAt(api, gridCorner(), win.AscCommon.AscBrowser.retinaPixelRatio);
    api.asc_registerCallback("asc_onContextMenu", (event) => {
      if (event) contextMenu.emit(toCellContextMenuRequest(event) ?? menuAtCell());
    });
    const openAtCell = () => {
      stayInCell();
      contextMenu.emit(menuAtCell());
    };
    onContextMenuKey(win, openAtCell, [NAME_BOX_ID, FORMULA_INPUT_ID], () => hasHeldInput(api));
    const isProtected = () => {
      const protection = api.asc_getProtectedSheet();
      return Boolean(protection?.asc_getSheet() && protection.asc_getObjects());
    };
    return {
      view: createCellViewCommands(api, win),
      search: createCellSearchCommands(api, win, () =>
        dispatch({ type: "searchCurrent", current: -1, total: 0 }),
      ),
      lockCells: createLockCells(api),
      // Die Änderungen der anderen übernimmt die Engine erst nach der offenen Zelle; ist das Eigene schon
      // gespeichert, brächte dieselbe Kopie noch einmal nichts (core-state.ts `modified`).
      copyLacks: () => isCellOpen(api) && api._haveOtherChanges() && !store.get().document.modified,
      onContextMenu: contextMenu.add,
      onFilter: filter.add,
      onUndoRefused: undoRefused.add,
      charts: createChartCommands(api, win.Asc),
      rules: createRuleCommands(api, win.Asc),
      pivots: createPivotCommands(api, win.Asc, refreshData, textsOf(options).pivotValueName),
      data: createDataCommands(api, win.Asc, () => {
        for (const delay of DATA_REFRESH_DELAYS) win.setTimeout(refreshData, delay);
      }),
      commands: createCellCommands(
        api,
        store.get,
        { aligns: win.AscCommon, Asc: win.Asc },
        createEngineColor(win.Asc.asc_CColor),
      ),
      sheets: createSheetCommands(api, store.get),
      comments: {
        ...selectingResolved(
          api,
          () => store.get().comments,
          createCommentCommands(
            cellCommentApi(api, isProtected),
            () => store.get().comments,
            options.user,
            () => {
              // On the active cell: the engine's comment is on the whole workbook unless told otherwise.
              const data = new win.Asc.asc_CCommentData();
              data.asc_putDocumentFlag(false);
              return data;
            },
            Date.now,
            undefined,
            // Die Tabelle nimmt Änderungen an Kommentaren immer an. Wartet „Rückgängig“ auf das Relay, schickt sie
            // danach aber nur dieses und leert ihren Verlauf (cell/model/CollaborativeEditing.js sendChanges).
            waitForUnlock(
              () => api.collaborativeEditing,
              () => api.forceSaveUndoRequest === true,
            ),
          ),
        ),
        // Auf einem geschützten Blatt kann man ihm nicht antworten.
        existing: () => (isProtected() ? null : commentOfCell(api)),
      },
    };
  },
  // web-apps shows the active sheet and resizes once the document is ready (Main.jsx onDocumentContentReady).
  contentReady: (api, win, { shared, onHeld }) => {
    restCellShortcuts(api, win.Asc);
    keepWholeCharacters(api.wb.cellEditor);
    keepBarCursor(api.wb.cellEditor);
    keepWaitingForFonts(api);
    if (shared) holdInput(win, api, win.document.getElementById(FORMULA_INPUT_ID), onHeld);
    api.asc_showWorksheet(api.asc_getActiveWorksheetIndex());
    // The red corner of commented cells, as web-apps shows them (common/mobile Comments.jsx).
    api.asc_showComments(false);
    api.asc_Resize();
  },
  resize: (api) => api.asc_Resize(),
  // A cell edited in the formula bar takes no keys from the hidden input (cell/view/CellEditorView.js
  // isTopLineActive, restoreFocus).
  typingIn: (api, win) =>
    api.wb.cellEditor.isTopLineActive ? win.document.getElementById(FORMULA_INPUT_ID) : null,
  // The spreadsheet has no SetUnchangedDocument; in a shared session its "modified" flag drops once
  // the relay has the changes (cell/api.js asc_isDocumentModified, History.Have_Changes).
  markUnchanged: () => {},
  endInput: (api) => api.asc_closeCellEditor(),
  printCommands: cellPrintCommands,
  sheetText,
  openInput: openCell,
};

/** Opens an .xlsx in the spreadsheet engine of a frame mounted with kind "cell" (see document.ts). */
export const openSheetDocument = (win: EngineWindow, options: OpenOptions): Promise<SheetEditor> =>
  openDocument(win as CellWindow, options, cellBinding);
