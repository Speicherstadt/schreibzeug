import type { CellEngineApi } from "./engine-types";

/**
 * Holt die Sperre für einen Bereich, wie die Engine selbst vor jeder Änderung an Zellen
 * (cell/view/WorksheetView.js _isLockedCells). Ein Builder-Skript fragt nicht danach, und zwei
 * Änderungen an einer Zelle ohne Sperre lassen die Editoren verschiedene Werte zeigen.
 */
export type LockCells = (sheet: string | undefined, range: string) => Promise<boolean>;

/** Die Engine gibt selbst nach 10 s auf (common/docscoapi.js errorTimeOut). */
const ANSWER_TIMEOUT_MS = 20_000;

type SheetView = ReturnType<CellEngineApi["wb"]["getWorksheet"]>;
type LockApi = Pick<
  CellEngineApi,
  "asc_getWorksheetsCount" | "asc_getWorksheetName" | "asc_getActiveWorksheetIndex"
> & { wb: Pick<CellEngineApi["wb"], "getWorksheet"> };

const askLock = (view: SheetView, range: string): Promise<boolean> =>
  new Promise((resolve) => {
    if (view.collaborativeEditing.getGlobalLock()) return resolve(false);
    const timer = setTimeout(() => resolve(false), ANSWER_TIMEOUT_MS);
    view._isLockedCells(view.model.getRange2(range).bbox, null, (isGranted) => {
      clearTimeout(timer);
      resolve(isGranted);
    });
  });

export const createLockCells =
  (api: LockApi): LockCells =>
  async (sheet, range) => {
    const names = Array.from({ length: api.asc_getWorksheetsCount() }, (_, index) =>
      api.asc_getWorksheetName(index),
    );
    const index = sheet ? names.indexOf(sheet) : api.asc_getActiveWorksheetIndex();
    // Dass es das Blatt nicht gibt, sagt das Skript.
    return index === -1 || askLock(api.wb.getWorksheet(index), range);
  };
