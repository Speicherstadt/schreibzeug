import { NUMBER_FORMATS } from "./cell-format";
import type { NumberFormat, SheetState } from "./cell-state";
import type { TextColor } from "./colors";
import type { CellEngineApi, CellWindow, EngineColor } from "./engine-types";
import { type AlignConstants, fromAlign } from "./events";
import { afterHeldInput } from "./held-commands";
import { afterLeavingCell } from "./open-cell";
import { type SheetOutcome, withSheetLock } from "./sheet-lock";
import type { Align } from "./state";

export type CellCommands = {
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleUnderline: () => void;
  toggleStrikeout: () => void;
  setFontName: (name: string) => void;
  setFontSize: (size: number) => void;
  setColor: (color: TextColor) => void;
  setFill: (color: TextColor) => void;
  setAlign: (align: Align) => void;
  toggleWrap: () => void;
  setNumberFormat: (format: NumberFormat) => void;
  /** Merges the selection, or splits it when it holds merged cells. */
  toggleMerge: () => void;
  insertRows: () => void;
  insertColumns: () => void;
  deleteRows: () => void;
  deleteColumns: () => void;
  undo: () => void;
  redo: () => void;
};

/** The largest font size a spreadsheet cell takes (web-apps EditCell.jsx onFontSize: 409). */
export const MAX_CELL_FONT_SIZE = 409;

/** Half points from 1 to 409, as Excel takes them. */
export const clampCellFontSize = (size: number): number =>
  Math.min(MAX_CELL_FONT_SIZE, Math.max(1, Math.round(size * 2) / 2));

/**
 * Commands on the selected cells (cell/api.js asc_setCell…, as web-apps' spreadsheeteditor/mobile
 * EditCell.jsx calls them). Toggles read the state, since the engine takes the target value.
 */
export const createCellCommands = (
  api: CellEngineApi,
  getState: () => SheetState,
  constants: { aligns: AlignConstants; Asc: CellWindow["Asc"] },
  engineColor: (color: TextColor) => EngineColor,
): CellCommands => {
  const { aligns, Asc } = constants;
  const cell = () => getState().cell;
  const later = (run: () => void) => () => afterHeldInput(api, run);
  const moving = (run: () => void) => () => afterLeavingCell(api, run);
  return {
    toggleBold: () => api.asc_setCellBold(!cell().bold),
    toggleItalic: () => api.asc_setCellItalic(!cell().italic),
    toggleUnderline: () => api.asc_setCellUnderline(!cell().underline),
    toggleStrikeout: () => api.asc_setCellStrikeout(!cell().strikeout),
    setFontName: (name) => api.asc_setCellFontName(name),
    setFontSize: (size) => api.asc_setCellFontSize(clampCellFontSize(size)),
    setColor: (color) => api.asc_setCellTextColor(engineColor(color)),
    // web-apps passes null for "no fill" (EditCell.jsx onFillColor).
    setFill: (color) => api.asc_setCellBackgroundColor(color === null ? null : engineColor(color)),
    setAlign: (align) => api.asc_setCellAlign(fromAlign(align, aligns)),
    toggleWrap: () => api.asc_setCellTextWrap(!cell().wrap),
    setNumberFormat: (format) => api.asc_setCellFormat(NUMBER_FORMATS[format]),
    toggleMerge: () =>
      api.asc_mergeCells(cell().merged ? Asc.c_oAscMergeOptions.None : Asc.c_oAscMergeOptions.Merge),
    // Sie verschieben Zellen; was noch wartet oder offen ist, stünde sonst in einer anderen Zelle.
    insertRows: moving(() => api.asc_insertCells(Asc.c_oAscInsertOptions.InsertRows)),
    insertColumns: moving(() => api.asc_insertCells(Asc.c_oAscInsertOptions.InsertColumns)),
    deleteRows: moving(() => api.asc_deleteCells(Asc.c_oAscDeleteOptions.DeleteRows)),
    deleteColumns: moving(() => api.asc_deleteCells(Asc.c_oAscDeleteOptions.DeleteColumns)),
    undo: later(() => api.asc_Undo()),
    redo: later(() => api.asc_Redo()),
  };
};

export type SheetCommands = {
  show: (index: number) => void;
  /** Adds a sheet named "Tabelle<n>" with the first free number, and shows it. */
  add: () => Promise<SheetOutcome>;
  /** Renames the sheet with this id; `invalid` when the name is not allowed or taken. `signal` gives up waiting. */
  rename: (id: string, name: string, signal?: AbortSignal) => Promise<SheetOutcome>;
  /** Deletes the active sheet; `invalid` for the last visible one. */
  remove: () => Promise<SheetOutcome>;
};

/** Characters Excel does not allow in sheet names (web-apps Statusbar.jsx renameWorksheet). */
const BAD_SHEET_NAME = /^'|[:\\/*?[\]]|'$/;

export const isValidSheetName = (name: string, taken: string[]): boolean => {
  const trimmed = name.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 31 &&
    !BAD_SHEET_NAME.test(trimmed) &&
    !taken.some((other) => other.toLowerCase() === trimmed.toLowerCase())
  );
};

/** "Tabelle1", "Tabelle2", …: the first name not taken, as German Excel names new sheets. */
export const nextSheetName = (taken: string[]): string => {
  const lower = new Set(taken.map((name) => name.toLowerCase()));
  let index = 1;
  while (lower.has(`tabelle${index}`)) index += 1;
  return `Tabelle${index}`;
};

/** The sheet tabs (cell/api.js, as web-apps' spreadsheeteditor/mobile Statusbar.jsx uses them). */
export const createSheetCommands = (api: CellEngineApi, getState: () => SheetState): SheetCommands => {
  const names = () => getState().sheets.map((sheet) => sheet.name);
  const activeId = () => getState().sheets[getState().activeSheet]?.id;
  return {
    show: (index) =>
      afterHeldInput(api, () => {
        api.asc_showWorksheet(index);
        // Bleibt die offene Zelle offen, vergisst die Engine, welches Blatt sie zeigt (cell/view/WorkbookView.js
        // showWorksheet). Der nächste Wechsel ließe die Zelle dann offen, und Text für das neue Blatt käme in sie.
        if (api.wb.wsActive === -1) api.asc_showWorksheet(api.asc_getActiveWorksheetIndex());
      }),
    add: () =>
      withSheetLock(api, () => {
        api.asc_addWorksheet(nextSheetName(names()));
        return undefined;
      }),
    rename: (id, name, signal) => {
      const trimmed = name.trim();
      return withSheetLock(
        api,
        () => {
          const { sheets } = getState();
          const others = sheets.filter((sheet) => sheet.id !== id).map((sheet) => sheet.name);
          // Ohne das Blatt nähme die Engine das aktive (cell/api.js asc_renameWorksheet).
          if (others.length === sheets.length) return "gone";
          if (!isValidSheetName(trimmed, others)) return "invalid";
          if (sheets.some((sheet) => sheet.id === id && sheet.name === trimmed)) return "done";
          if (api.asc_isProtectedWorkbook()) return "protected";
          api.asc_renameWorksheet(trimmed, id);
          return undefined;
        },
        { signal, staysOnSheet: true },
      );
    },
    remove: () => {
      const id = activeId();
      return withSheetLock(api, () => {
        const { sheets } = getState();
        const index = sheets.findIndex((sheet) => sheet.id === id);
        // Jemand anderes hat es inzwischen gelöscht.
        if (index === -1) return "done";
        if (api.asc_isProtectedWorkbook()) return "protected";
        if (sheets.filter((sheet) => !sheet.hidden).length <= 1) return "invalid";
        api.asc_deleteWorksheet([index]);
        return undefined;
      });
    },
  };
};
