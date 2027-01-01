import type { CellEngineApi, LockableSheet } from "./engine-types";
import { ANSWER_TIMEOUT_MS } from "./lock-answer";

/**
 * Holt die Sperre für einen Bereich, wie die Engine selbst vor jeder Änderung an Zellen
 * (cell/view/WorksheetView.js _isLockedCells). Ein Builder-Skript fragt nicht danach, und zwei
 * Änderungen an einer Zelle ohne Sperre lassen die Editoren verschiedene Werte zeigen.
 * Antwortet mit dem Namen des Blatts, `null` ohne Sperre: Bis dahin kann ein anderes Blatt aktiv sein.
 */
export type LockCells = (sheet: string | undefined, range: string) => Promise<string | null>;

/** cell/apiDefines.js c_oAscLockTypeElem.Range */
const RANGE = 1;
/** common/commonDefines.js c_oAscLockTypes.kLockTypeOther */
export const LOCKED_BY_OTHERS = 3;

type LockApi = Pick<
  CellEngineApi,
  "asc_getWorksheetsCount" | "asc_getWorksheetName" | "asc_getActiveWorksheetIndex" | "canEdit"
> & { wb: { getWorksheet(index?: number): LockableSheet } };

/**
 * Ein Relay vor #390, etwa während einer Aktualisierung, sagt auch für Bereiche zu, die sich mit einem gerade
 * vergebenen überschneiden. Es schickt aber immer alle Sperren mit: Wer dort Zweiter ist, kennt die erste, wenn die
 * Zusage kommt.
 */
const isLockedByOthers = ({ collaborativeEditing: editing, model }: LockableSheet, bbox: object): boolean => {
  const wanted = editing.getLockInfo(RANGE, null, model.getId(), bbox);
  return editing.getLockIntersection(wanted, LOCKED_BY_OTHERS, false) !== false;
};

const askLock = (view: LockableSheet, range: string): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ANSWER_TIMEOUT_MS);
    const { bbox } = view.model.getRange2(range);
    view._isLockedCells(bbox, null, (isGranted) => {
      clearTimeout(timer);
      resolve(isGranted && !isLockedByOthers(view, bbox));
    });
  });

export const createLockCells =
  (api: LockApi): LockCells =>
  async (sheet, range) => {
    const names = Array.from({ length: api.asc_getWorksheetsCount() }, (_, index) =>
      api.asc_getWorksheetName(index),
    );
    const index = sheet ? names.indexOf(sheet) : api.asc_getActiveWorksheetIndex();
    const name = names[index];
    // Dass es das Blatt nicht gibt, sagt das Skript.
    if (name === undefined) return sheet ?? null;
    // Auch das sagt das Skript; das Relay antwortet einem Tab, den es getrennt hat, nicht mehr.
    if (!api.canEdit()) return name;
    return (await askLock(api.wb.getWorksheet(index), range)) ? name : null;
  };
