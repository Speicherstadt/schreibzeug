/*
 * „Rückgängig“ in der Tabelle, zu zweit, über eingefügte und gelöschte Zeilen und Spalten hinweg (#822).
 *
 * Zu zweit nimmt die Engine einen Schritt mit einem Gegenstück zurück, das sie an den gemeinsamen Verlauf hängt
 * (common/collaborativeHistory.js `UndoOwnPoint`). Was inzwischen von anderen kam, rechnet sie dabei um, als hätte es den
 * Schritt nie gegeben. Für frühere Schritte soll danach beides nicht mehr zählen, der Schritt und sein Gegenstück.
 *
 * In der Tabelle ging daran zweierlei schief:
 * - Sie legt das Gegenstück neu an (cell/model/History.js `Item_ToSerializable`), und seine Markierung ging verloren. Es
 *   verschob die Zellen früherer Schritte allein, und deren alter Wert landete daneben.
 * - Beim Umrechnen fremder Zeilen und Spalten nahm sie ein falsches Vorzeichen und deren Höhe statt der eigenen
 *   (cell/model/UndoRedo.js `UndoRedoWoorksheet.CommuteRelated`). Schon der zurückgeholte Inhalt einer gelöschten Zeile
 *   konnte so über der nächsten landen.
 *
 * Lässt sich ein Platz nicht sicher bestimmen, geschieht nichts: wenn jemand die Zelle gelöscht hat, oder Zellen
 * verschoben, die nur zum Teil in den eigenen Zeilen liegen.
 */

type Area = { r1: number; c1: number; r2: number; c2: number };
/** cell/model/UndoRedo.js UndoRedoData_FromToRowCol: Zeilen oder Spalten von bis. */
type Lines = { from: number; to: number };
/** UndoRedoData_FromTo: `sheetIdTo` nur, wenn die Zellen auf ein anderes Blatt kamen. */
type Moved = { from: Area; to: Area; sheetIdTo?: string | null };

/** cell/model/UndoRedo.js UndoRedoItemSerializable */
type Change = {
  oClass?: unknown;
  nActionType?: number;
  nSheetId?: string | null;
  oData?: unknown;
  /** Ob frühere Schritte die Änderung übergehen. */
  SetReverted(isReverted: boolean): void;
};

/** common/collaborativeHistory.js */
type SharedHistory = {
  Changes: (Change | null)[];
  /** Die eigenen Schritte, die sich noch zurücknehmen lassen. */
  OwnRanges: { Position: number; Length: number }[];
  /** Nimmt den letzten zurück und hängt sein Gegenstück an `Changes`; fehlen die Zellen, fällt er nur heraus. */
  UndoOwnPoint(): unknown[];
};

/** cell/model/UndoRedo.js UndoRedoWoorksheet */
type WorksheetChanges = {
  /** Rechnet `undone` und `later` um, als käme `undone` zuletzt; `false`, wenn das nicht geht. */
  CommuteRelated(undone: Change, later: Change): boolean;
  /** Wo eine Zelle nach der Änderung liegt, merkt es sich selbst; `false`, wenn es sie dann nicht mehr gibt. */
  CommuteRelatedCell2(row: number, column: number, change: Change): boolean;
  /** Schreibt in `area`, wo es nach der Änderung liegt; `false`, wenn es das dann nicht mehr gibt. */
  CommuteRelatedRange(area: Area, change: Change): boolean;
};

const LINES = {
  historyitem_Worksheet_AddRows: { axis: "rows", isAdded: true },
  historyitem_Worksheet_RemoveRows: { axis: "rows", isAdded: false },
  historyitem_Worksheet_AddCols: { axis: "columns", isAdded: true },
  historyitem_Worksheet_RemoveCols: { axis: "columns", isAdded: false },
} as const;
const SHIFTS = [
  "historyitem_Worksheet_ShiftCellsLeft",
  "historyitem_Worksheet_ShiftCellsRight",
  "historyitem_Worksheet_ShiftCellsTop",
  "historyitem_Worksheet_ShiftCellsBottom",
] as const;

/** Aus dem Rahmen der Tabelle (CellWindow). */
export type UndoAgainWindow = {
  AscCommon: { CollaborativeEditing?: { CoHistory: SharedHistory } | undefined };
  AscCommonExcel: { g_oUndoRedoWorksheet: WorksheetChanges };
  /** cell/model/History.js */
  AscCH: Record<keyof typeof LINES | (typeof SHIFTS)[number] | "historyitem_Worksheet_MoveRange", number>;
};

const moveBy = (lines: Lines, by: number): true => {
  lines.from += by;
  lines.to += by;
  return true;
};
const sizeOf = ({ from, to }: Lines): number => to - from + 1;

/**
 * Tauscht zwei Änderungen an Zeilen oder an Spalten: `undone` kommt danach zuletzt, `later` so, als hätte es den
 * zurückgenommenen Schritt nie gegeben. `false`, wenn eine mitten in der anderen liegt.
 */
const swap = (
  undone: { lines: Lines; isAdded: boolean },
  later: { lines: Lines; isAdded: boolean },
): boolean => {
  const own = undone.lines;
  const other = later.lines;
  // Zurückgeholte Zeilen sind noch nicht da: Sie haben nur eine Stelle, keine Höhe. Ebenso fremde, neu eingefügte.
  const ownEnd = undone.isAdded ? own.from - 1 : own.to;
  const otherEnd = later.isAdded ? other.from - 1 : other.to;
  if (otherEnd < own.from) return moveBy(own, later.isAdded ? sizeOf(other) : -sizeOf(other));
  if (ownEnd < other.from) return moveBy(other, undone.isAdded ? sizeOf(own) : -sizeOf(own));
  return false;
};

/** Ob Zellen zum Teil in den eingefügten Zeilen liegen, oder auf beiden Seiten der Stelle, an die gelöschte zurückkommen. */
const isCut = (cells: Lines, { lines, isAdded }: { lines: Lines; isAdded: boolean }): boolean =>
  isAdded
    ? cells.from < lines.from && lines.from <= cells.to
    : cells.from <= lines.to && lines.from <= cells.to;

/** Alles in einer Änderung, was einen Platz nennt. */
const placesOf = (data: unknown): object[] => {
  const { from, to } = data as Partial<Moved>;
  return [data, from, to].filter((place) => typeof place === "object" && place !== null);
};

/** Merkt sich, wo Änderungen liegen; gibt zurück, was sie wieder dorthin setzt. */
const keepPlaces = (changes: Change[]): (() => void) => {
  const kept = changes
    .flatMap(({ oData }) => placesOf(oData))
    .map((place) => ({ place, before: { ...place } }));
  return () => {
    for (const { place, before } of kept) Object.assign(place, before);
  };
};

export const undoPastLines = ({ AscCommon, AscCommonExcel, AscCH }: UndoAgainWindow): void => {
  const history = AscCommon.CollaborativeEditing?.CoHistory;
  if (!history) return;
  const { g_oUndoRedoWorksheet: sheetChanges } = AscCommonExcel;
  const lineKinds = new Map(
    (Object.keys(LINES) as (keyof typeof LINES)[]).map((name) => [AscCH[name], LINES[name]]),
  );
  const shifts = new Set(SHIFTS.map((name) => AscCH[name]));
  const MOVE = AscCH.historyitem_Worksheet_MoveRange;
  const movesCells = ({ oClass, nActionType = 0 }: Change): boolean =>
    oClass === sheetChanges &&
    (lineKinds.has(nActionType) || shifts.has(nActionType) || nActionType === MOVE);

  /** Die Zellen auf dem Blatt der Änderung, die sie weichen lässt oder verschiebt. */
  const areasOf = ({ nActionType, nSheetId, oData }: Change): Area[] => {
    if (nActionType !== MOVE) return [oData as Area];
    const { from, to, sheetIdTo } = oData as Moved;
    return (sheetIdTo ?? nSheetId) === nSheetId ? [from, to] : [from];
  };

  const { CommuteRelated: follow } = sheetChanges;
  sheetChanges.CommuteRelated = (undone, later) => {
    const own = lineKinds.get(undone.nActionType ?? 0);
    if (!own) return follow.call(sheetChanges, undone, later);
    if (!movesCells(later) || undone.nSheetId !== later.nSheetId) return true;
    const other = lineKinds.get(later.nActionType ?? 0);
    const step = { lines: undone.oData as Lines, isAdded: own.isAdded };
    if (!other) {
      const isRow = own.axis === "rows";
      const toLines = ({ r1, c1, r2, c2 }: Area): Lines =>
        isRow ? { from: r1, to: r2 } : { from: c1, to: c2 };
      return areasOf(later).every(
        (area) => !isCut(toLines(area), step) && sheetChanges.CommuteRelatedRange(area, undone),
      );
    }
    if (own.axis !== other.axis) return true;
    return swap(step, { lines: later.oData as Lines, isAdded: other.isAdded });
  };

  // Die Engine sah zuerst nach, ob die Zelle unter der ersten gelöschten Zeile liegt, und gab ihr dann einen Platz darüber.
  const { CommuteRelatedCell2: placeCell } = sheetChanges;
  sheetChanges.CommuteRelatedCell2 = (row, column, change) => {
    const kind = change.oClass === sheetChanges && lineKinds.get(change.nActionType ?? 0);
    if (kind && !kind.isAdded) {
      const { from, to } = change.oData as Lines;
      const index = kind.axis === "rows" ? row : column;
      if (from <= index && index <= to) return false;
    }
    return placeCell.call(sheetChanges, row, column, change);
  };

  const { UndoOwnPoint: undo } = history;
  history.UndoOwnPoint = () => {
    const start = history.OwnRanges.at(-1)?.Position ?? history.Changes.length;
    const end = history.Changes.length;
    const since = history.Changes.slice(start).filter((change) => change !== null);
    const putBack = keepPlaces(since.filter(movesCells));
    const result = undo.call(history);
    // Ging es nicht, gilt der Schritt weiter, und was die Engine bis dahin umgerechnet hat, stimmte nicht mehr.
    if (history.Changes.length === end) putBack();
    for (const counterpart of history.Changes.slice(end)) counterpart?.SetReverted(true);
    return result;
  };
};
