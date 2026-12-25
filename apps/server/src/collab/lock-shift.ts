/**
 * Fügt jemand in einer Tabelle Zeilen oder Spalten ein oder löscht welche, rücken die Zellen dahinter, und
 * mit ihnen die Sperren der anderen. Jede Engine rechnet das für sich um (sdkjs cell/model/
 * CollaborativeEditing.js `_recalcLockArray`), und ebenso DocsCoServer (`_recalcLockArray`). Ohne das lehnte
 * das Relay die freie Zelle ab, an der die Sperre vorher lag, und vergäbe die, in der jemand schreibt.
 */
import { isRange, type Locks, SHEET_LOCK, SHEET_SUBTYPE, type SheetBlock } from "./locks";

/** sdkjs cell/apiDefines.js c_oAscRecalcIndexTypes.RecalcIndexAdd; das andere ist ein Löschen. */
const ADDED = 1;

/** Mehr Schritte, als sich bei so vielen Sperren umrechnen lassen, ohne den Server aufzuhalten. */
const MAX_WORK = 1_000_000;

/** Gleiche Schritte hintereinander: ab `position` rückt alles um `by`, je Zeile oder Spalte um eine. */
type Shift = { position: number; isAdded: boolean; count: number };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Die Schritte eines Blatts. Die aus fremden Änderungen (`m_bIsSaveIndex`) hat schon deren Absender gemeldet. */
const shiftsOf = (index: unknown, sheetId: string): Shift[] => {
  const sheet = isObject(index) && Object.hasOwn(index, sheetId) ? index[sheetId] : null;
  const steps = isObject(sheet) && Array.isArray(sheet._arrElements) ? sheet._arrElements : [];
  return steps.reduce<Shift[]>((shifts, step: unknown) => {
    if (!isObject(step) || step.m_bIsSaveIndex === true) return shifts;
    const { _position: position, _recalcType: type, _count: count } = step;
    if (typeof position !== "number" || count !== 1) return shifts;
    const last = shifts.at(-1);
    const isAdded = type === ADDED;
    if (last?.position === position && last.isAdded === isAdded) last.count += 1;
    else shifts.push({ position, isAdded, count: 1 });
    return shifts;
  }, []);
};

/** Gelöscht wird je Schritt eine: Was näher dahinter liegt, rückt nur bis davor. */
const shifted = (shifts: Shift[], place: number): number =>
  shifts.reduce((at, { position, isAdded, count }) => {
    if (at < position) return at;
    return isAdded ? at + count : Math.max(at - count, position - 1);
  }, place);

const parse = (info: unknown): Record<string, unknown> | null => {
  if (typeof info !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(info);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/** Die Sperren, nachdem `user` gespeichert hat, was `info` (`excelAdditionalInfo`) über Zeilen und Spalten sagt. */
export const shiftLocks = (locks: Locks, user: string, info: unknown): Locks => {
  const moved = parse(info);
  if (!moved || (!moved.indexCols && !moved.indexRows)) return locks;
  const bySheet = new Map<string, { columns: Shift[]; rows: Shift[] }>();
  const movesOf = (sheetId: string) => {
    const known = bySheet.get(sheetId);
    if (known) return known;
    const moves = { columns: shiftsOf(moved.indexCols, sheetId), rows: shiftsOf(moved.indexRows, sheetId) };
    bySheet.set(sheetId, moves);
    return moves;
  };
  const entries = Object.entries(locks);
  return Object.fromEntries(
    entries.map(([key, lock]) => {
      const block = lock.block as SheetBlock | null;
      const range = block?.rangeOrObjectId;
      const sheetId = block?.sheetId;
      if (lock.user === user || block?.type !== SHEET_LOCK.Range || !isRange(range)) return [key, lock];
      if (typeof sheetId !== "string") return [key, lock];
      if (block.subType === SHEET_SUBTYPE.InsertColumns || block.subType === SHEET_SUBTYPE.InsertRows)
        return [key, lock];
      const { columns, rows } = movesOf(sheetId);
      if ((columns.length + rows.length) * entries.length > MAX_WORK) return [key, lock];
      const rangeOrObjectId = {
        ...range,
        c1: shifted(columns, range.c1),
        c2: shifted(columns, range.c2),
        r1: shifted(rows, range.r1),
        r2: shifted(rows, range.r2),
      };
      return [key, { ...lock, block: { ...block, rangeOrObjectId } }];
    }),
  );
};
