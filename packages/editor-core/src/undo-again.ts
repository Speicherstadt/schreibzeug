/*
 * Mehrmals „Rückgängig“ nacheinander in der Tabelle, zu zweit (#822).
 *
 * Zu zweit nimmt die Engine einen Schritt mit einem Gegenstück zurück und hängt es an den gemeinsamen Verlauf
 * (common/collaborativeHistory.js `UndoOwnPoint`). Beim nächsten „Rückgängig“ rechnet sie jede spätere Änderung auf die
 * Zelle um und will dabei beide übergehen. In der Tabelle legt sie das Gegenstück aber neu an (cell/model/History.js
 * `Item_ToSerializable`), und die Markierung ging verloren: Es schob die Zelle allein, und der alte Wert landete daneben.
 *
 * Hat jemand anderes zwischen Schritt und Gegenstück Zeilen, Spalten oder Zellen verschoben, zählen stattdessen beide:
 * Dessen Zeilen sind so gezählt, wie das Blatt mit dem Schritt aussah. Gibt es die Zelle dann nicht, nimmt die Engine
 * nichts zurück, statt zu raten.
 */

/** cell/model/UndoRedo.js UndoRedoItemSerializable */
type Change = {
  oClass?: unknown;
  nActionType?: number;
  nSheetId?: string | null;
  IsReverted(): boolean | undefined;
  /** Ob das Umrechnen die Änderung übergeht. */
  SetReverted(isReverted: boolean): void;
};

/** common/collaborativeHistory.js */
type SharedHistory = {
  Changes: (Change | null)[];
  /** Die eigenen Schritte, die sich noch zurücknehmen lassen. */
  OwnRanges: { Position: number; Length: number }[];
  /** Nimmt den letzten zurück und hängt sein Gegenstück an `Changes`. */
  UndoOwnPoint(): unknown[];
};

/** cell/model/History.js `AscCH`: was Zellen an einen anderen Platz bringt. */
const MOVES = [
  "historyitem_Worksheet_AddRows",
  "historyitem_Worksheet_RemoveRows",
  "historyitem_Worksheet_AddCols",
  "historyitem_Worksheet_RemoveCols",
  "historyitem_Worksheet_ShiftCellsLeft",
  "historyitem_Worksheet_ShiftCellsRight",
  "historyitem_Worksheet_ShiftCellsTop",
  "historyitem_Worksheet_ShiftCellsBottom",
  "historyitem_Worksheet_MoveRange",
] as const;

/** Aus dem Rahmen der Tabelle (CellWindow). */
export type UndoAgainWindow = {
  AscCommon: { CollaborativeEditing?: { CoHistory: SharedHistory } | undefined };
  AscCommonExcel: { g_oUndoRedoWorksheet: unknown };
  AscCH: Record<(typeof MOVES)[number], number>;
};

export const countUndoneInPairs = ({ AscCommon, AscCommonExcel, AscCH }: UndoAgainWindow): void => {
  const history = AscCommon.CollaborativeEditing?.CoHistory;
  if (!history) return;
  const { UndoOwnPoint: undo } = history;
  const moves = new Set<number | undefined>(MOVES.map((name) => AscCH[name]));
  const changesBetween = (start: number, end: number): Change[] =>
    history.Changes.slice(start, end).filter((change) => change !== null);
  /** Die Blätter, auf denen diese Änderungen Zellen verschoben haben und das beim Umrechnen noch zählt. */
  const sheetsMoved = (changes: Change[]): (string | null | undefined)[] =>
    changes
      .filter(
        ({ oClass, nActionType }) => oClass === AscCommonExcel.g_oUndoRedoWorksheet && moves.has(nActionType),
      )
      .filter((change) => !change.IsReverted())
      .map(({ nSheetId }) => nSheetId);

  history.UndoOwnPoint = () => {
    const step = history.OwnRanges.at(-1);
    const end = history.Changes.length;
    const result = undo.call(history);
    if (!step || history.Changes.length === end) return result;
    const stepEnd = step.Position + step.Length;
    const counterpart = changesBetween(end, history.Changes.length);
    const meanwhile = sheetsMoved(changesBetween(stepEnd, end));
    const areBothCounted = sheetsMoved(counterpart).some((sheet) => meanwhile.includes(sheet));
    const undone = changesBetween(step.Position, stepEnd);
    for (const change of areBothCounted ? undone : counterpart) change.SetReverted(!areBothCounted);
    return result;
  };
};
