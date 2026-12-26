/**
 * Locks of an editing session: who is changing which part of the document. Ported from the
 * Document Server (server DocService/sources/DocsCoServer.js getLock, _checkLockWord,
 * _checkLockExcel, compareExcelBlock, _checkLockPresentation, comparePresentationBlock), so the
 * engine sees the answers it expects.
 */

import { MAX_LOCK_BYTES } from "./limits";

export type Lock = { time: number; user: string; block: unknown };
export type Locks = Record<string, Lock>;

/** DocsCoServer EditorTypes: what `auth` names as `editorType`. */
export const EDITOR_TYPE = { document: 0, spreadsheet: 1, presentation: 2 } as const;

/** DocsCoServer c_oAscLockTypeElem: what a spreadsheet lock covers. */
export const SHEET_LOCK = { Range: 1, Object: 2, Sheet: 3 } as const;

/** DocsCoServer c_oAscLockTypeElemSubType. */
export const SHEET_SUBTYPE = {
  DeleteColumns: 1,
  InsertColumns: 2,
  DeleteRows: 3,
  InsertRows: 4,
  ChangeProperties: 5,
} as const;

/** DocsCoServer c_oAscLockTypeElemPresentation. */
const SLIDE_LOCK = { Object: 1, Slide: 2, Presentation: 3 } as const;

type Range = { c1: number; c2: number; r1: number; r2: number };

/** A spreadsheet block: `{ sheetId, type, subType, rangeOrObjectId, guid }`. */
export type SheetBlock = {
  sheetId?: unknown;
  type?: number;
  subType?: number | null;
  rangeOrObjectId?: unknown;
};

/** A presentation block: `{ type, val }` or `{ type, slideId, objId }`. */
type SlideBlock = { type?: number; val?: unknown; slideId?: unknown; objId?: unknown };

/** A lock's key: the block's guid (spreadsheets, presentations), or the block itself (text). */
export const lockKey = (block: unknown): string =>
  typeof block === "object" && block && "guid" in block
    ? String((block as { guid: unknown }).guid)
    : String(block);

const intersects = (a: Range, b: Range): boolean =>
  !(b.c1 > a.c2 || b.c2 < a.c1 || b.r1 > a.r2 || b.r2 < a.r1);

/** Nur mit Zahlen: Ein Objekt an ihrer Stelle würfe beim Vergleichen, und zwar in der Nachricht von jemand anderem. */
export const isRange = (value: unknown): value is Range =>
  typeof value === "object" &&
  value !== null &&
  // Ausgeschrieben: Ein `every` über die Namen kostete bei jedem Vergleich mehr als alles andere.
  typeof (value as Range).c1 === "number" &&
  typeof (value as Range).c2 === "number" &&
  typeof (value as Range).r1 === "number" &&
  typeof (value as Range).r2 === "number";

/** DocsCoServer compareExcelBlock: whether a new block collides with someone else's. */
const sheetBlocksCollide = (next: SheetBlock, old: SheetBlock): boolean => {
  const nextSubType = next.subType ?? null;
  const oldSubType = old.subType ?? null;
  // Both insert or remove rows or columns.
  if (nextSubType !== null && oldSubType !== null) return true;
  // A lock from changing properties counts only against a whole sheet.
  if (
    (oldSubType === SHEET_SUBTYPE.ChangeProperties && next.type !== SHEET_LOCK.Sheet) ||
    (nextSubType === SHEET_SUBTYPE.ChangeProperties && old.type !== SHEET_LOCK.Sheet)
  ) {
    return false;
  }
  switch (next.type) {
    case SHEET_LOCK.Range:
      if (old.type === SHEET_LOCK.Sheet) return true;
      if (old.type !== SHEET_LOCK.Range) return false;
      if (oldSubType === SHEET_SUBTYPE.InsertRows || oldSubType === SHEET_SUBTYPE.InsertColumns) return false;
      return isRange(next.rangeOrObjectId) && isRange(old.rangeOrObjectId)
        ? intersects(next.rangeOrObjectId, old.rangeOrObjectId)
        : false;
    case SHEET_LOCK.Sheet:
      return true;
    case SHEET_LOCK.Object:
      return (
        old.type === SHEET_LOCK.Sheet ||
        (old.type === SHEET_LOCK.Object && old.rangeOrObjectId === next.rangeOrObjectId)
      );
    default:
      return false;
  }
};

/** Ob die Blöcke neben den Sperren der anderen (`theirs`) vergeben werden dürfen. */
type Check = (theirs: Lock[], blocks: unknown[]) => boolean;

/** DocsCoServer _checkLockExcel. */
const checkSheetLocks: Check = (theirs, blocks) =>
  blocks.every((raw) => {
    const block = raw as SheetBlock;
    return theirs.every((lock) => {
      const held = (lock.block ?? null) as SheetBlock | null;
      // Someone else holding a sheet blocks every sheet lock (so nobody deletes all sheets).
      if (block.type === SHEET_LOCK.Sheet && held?.type === SHEET_LOCK.Sheet) return false;
      return !held || block.sheetId !== held.sheetId || !sheetBlocksCollide(block, held);
    });
  });

/** DocsCoServer comparePresentationBlock. */
const slideBlocksCollide = (next: SlideBlock, old: SlideBlock): boolean => {
  switch (next.type) {
    case SLIDE_LOCK.Presentation:
      return old.type === SLIDE_LOCK.Presentation && next.val === old.val;
    case SLIDE_LOCK.Slide:
      if (old.type === SLIDE_LOCK.Slide) return next.val === old.val;
      return old.type === SLIDE_LOCK.Object && next.val === old.slideId;
    case SLIDE_LOCK.Object:
      if (old.type === SLIDE_LOCK.Slide) return next.slideId === old.val;
      return old.type === SLIDE_LOCK.Object && next.objId === old.objId;
    default:
      return false;
  }
};

/** DocsCoServer _checkLockPresentation. */
const checkSlideLocks: Check = (theirs, blocks) =>
  blocks.every((raw) =>
    theirs.every((lock) => !lock.block || !slideBlocksCollide(raw as SlideBlock, lock.block as SlideBlock)),
  );

/** DocsCoServer _checkLockWord: text documents grant every lock. */
const checkTextLocks: Check = () => true;

const CHECKS: Record<number, Check> = {
  [EDITOR_TYPE.document]: checkTextLocks,
  [EDITOR_TYPE.spreadsheet]: checkSheetLocks,
  [EDITOR_TYPE.presentation]: checkSlideLocks,
};

/**
 * So viele Vergleiche macht eine Anfrage höchstens; mehr lehnt das Relay ab. Eine Engine fragt nach wenigen
 * Bereichen. Alle Sitzungen teilen sich einen Prozess, und eine Nachricht darf Zehntausende Blöcke haben
 * (limits.ts MAX_MESSAGE_BYTES).
 */
const MAX_COMPARISONS = 1_000_000;

const checkFor = (editorType: number): Check => {
  const check = CHECKS[editorType] ?? checkTextLocks;
  if (check === checkTextLocks) return check;
  return (theirs, blocks) => theirs.length * blocks.length <= MAX_COMPARISONS && check(theirs, blocks);
};

const locksOfOthers = (locks: Locks, user: string): Lock[] =>
  Object.values(locks).filter((lock) => lock.user !== user);

/** Wie groß Sperren als JSON sind; `grant` zählt mit, statt bei jeder Anfrage alle neu zu schreiben. */
const sizes = new WeakMap<Locks, number>();
const sizeOf = (locks: Locks): number => {
  const size = sizes.get(locks) ?? JSON.stringify(locks).length;
  sizes.set(locks, size);
  return size;
};

/** Null, wenn die Sitzung damit zu viel hielte (limits.ts MAX_LOCK_BYTES). */
const grant = (locks: Locks, blocks: unknown[], user: string, now: number): Locks | null => {
  const added = blocks.filter((block) => !Object.hasOwn(locks, lockKey(block)));
  if (added.length === 0) return locks;
  const fresh: Locks = Object.fromEntries(added.map((block) => [lockKey(block), { time: now, user, block }]));
  const size = sizeOf(locks) + JSON.stringify(fresh).length;
  if (size > MAX_LOCK_BYTES) return null;
  const granted = { ...fresh, ...locks };
  sizes.set(granted, size);
  return granted;
};

/**
 * Die Sperren, um die es in einer Anfrage ging, mit ihren Haltern: Nur sie gehen an alle. DocsCoServer
 * schickt jedes Mal alle; die Engine fügt aber nur hinzu, was sie hört, und streicht nichts, was fehlt
 * (sdkjs common/docscoapi.js `_onGetLock`). Alle auf einmal bekommt, wer dazukommt (`locksForAuth`).
 */
export const locksOn = (locks: Locks, blocks: unknown[]): Locks =>
  Object.fromEntries(
    blocks.flatMap((block) => {
      const key = lockKey(block);
      const lock = Object.hasOwn(locks, key) ? locks[key] : undefined;
      return lock ? [[key, lock]] : [];
    }),
  );

/**
 * Wie getLock von DocsCoServer: Die Regel des Editors entscheidet, ob es alle Blöcke gibt oder keinen
 * (dann null). Ein schon vergebener behält seinen Halter.
 *
 * Anders als dort gilt die Regel immer, nicht nur, wenn eine der Kennungen schon vergeben ist: Eine
 * Tabelle gibt jeder Anfrage eine neue, und so bekämen zwei dieselbe Zelle (#390).
 */
export const tryLocks = (
  locks: Locks,
  blocks: unknown[],
  user: string,
  now: number,
  editorType: number,
): Locks | null => {
  const isFree = checkFor(editorType)(locksOfOthers(locks, user), blocks);
  return isFree ? grant(locks, blocks, user, now) : null;
};

/**
 * Die Blöcke, die eine Engine nach einer Unterbrechung noch hält, oder null: Dann muss sie das Dokument
 * neu öffnen. Deshalb gilt hier weiter die Regel von DocsCoServer (getLock mit bIsRestore), die nur
 * vergleicht, wenn eine Kennung schon vergeben ist: Wer kurz weg war, soll nicht deshalb hinaus.
 */
export const restoreLocks = (
  locks: Locks,
  blocks: unknown[],
  user: string,
  now: number,
  editorType: number,
): Locks | null => {
  const isTaken = blocks.some((block) => lockKey(block) in locks);
  return isTaken ? tryLocks(locks, blocks, user, now, editorType) : grant(locks, blocks, user, now);
};

/**
 * Was eine Engine hört, deren Blöcke abgelehnt sind. In der Liste für alle sucht sie die Kennung ihres
 * ersten Blocks und verwirft die Eingabe, wenn jemand anderes ihn hält; fehlt sie, wartet sie zehn
 * Sekunden, und bis dahin gilt die Eingabe (sdkjs common/docscoapi.js `_onGetLock`, `errorTimeOut`).
 * DocsCoServer lässt sie warten. Hier steht der Block kurz unter dem Namen dessen, der ihn verhindert,
 * und wird gleich wieder frei, damit er nach dessen Speichern nicht gesperrt bleibt.
 */
export const refusal = (
  locks: Locks,
  blocks: unknown[],
  user: string,
  now: number,
  editorType: number,
): Record<string, unknown>[] => {
  const [block] = blocks;
  const theirs = locksOfOthers(locks, user);
  const check = checkFor(editorType);
  const isTooMany = theirs.length * blocks.length > MAX_COMPARISONS;
  const holder = isTooMany ? theirs[0] : theirs.find((lock) => !check([lock], blocks));
  if (!holder || lockKey(block) in locks) return [];
  const lock: Lock = { time: now, user: holder.user, block };
  return [
    { type: "getLock", locks: { [lockKey(block)]: lock } },
    { type: "releaseLock", locks: [{ ...lock, changes: null }] },
  ];
};

/** How `auth` hands over the locks: a map for text documents, a list otherwise (DocsCoServer sendAuthInfo). */
export const locksForAuth = (locks: Locks, editorType: number): Locks | Lock[] =>
  editorType === EDITOR_TYPE.document ? locks : Object.values(locks);
