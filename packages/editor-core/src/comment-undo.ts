import type { SharedHistory } from "./own-changes";

/*
 * „Rückgängig“ für einen Kommentar auf einem Wort, zu zweit (#502).
 *
 * Für die Marken hat die Engine den Lauf geteilt: Was hinter der Stelle steht, ist seitdem eine Kopie in einem neuen
 * Lauf (word/Editor/Run.js Split2). Zurück nimmt sie auch das: Sie stellt den Text im alten Lauf wieder her und nimmt
 * den neuen weg (common/collaborativeHistory.js GetReverseOwnChanges). Hat inzwischen jemand anderes einen der Läufe
 * geändert, etwa selbst dort kommentiert, geht das schief: Dessen Kopie bleibt stehen, der Text steht doppelt da oder
 * in falscher Reihenfolge, und was in den neuen Lauf getippt wurde, ist weg.
 *
 * Dann bleibt der Lauf hier geteilt, was niemand sieht, und zurück gehen nur Kommentar und Marken.
 */

/** common/HistoryCommon.js `CChangesBase`, so weit es diese Datei braucht. */
type Change = {
  Type: number;
  GetClass(): unknown;
  IsContentChange(): boolean;
  /** Ob „Rückgängig“ sie schon zurückgenommen hat. */
  IsReverted(): boolean;
  /** Nur, was etwas einfügt oder herausnimmt. */
  IsAdd?(): boolean;
  Items?: unknown[];
  /** word/Editor/RunChanges.js CChangesRunOnStartSplit, CChangesRunOnEndSplit: der neue Lauf. */
  NextRun?: unknown;
};

export type UndoneHistory = SharedHistory & {
  /** Die Gegenstücke zum letzten Bereich in `OwnRanges`, der damit wegfällt. */
  GetReverseOwnChanges(): unknown[];
};

/** Aus dem Rahmen des Texteditors (WordWindow). */
export type CommentUndoWindow = {
  AscDFH: { historyitem_ParaRun_OnStartSplit: number; historyitem_ParaRun_OnEndSplit: number };
  AscCommon: {
    ParaComment: new (...args: never[]) => object;
    CollaborativeEditing?: { CoHistory: UndoneHistory } | undefined;
  };
};

/** Wo in `Changes` ein Lauf für eine Marke geteilt ist, `end` danach, und welche beiden Läufe es sind. */
type Split = { start: number; end: number; runs: unknown[] };

const adds = (change: Change | null | undefined, isWanted: (item: unknown) => boolean): boolean =>
  change?.IsContentChange() === true && change.IsAdd?.() === true && change.Items?.some(isWanted) === true;

/** Erst teilt die Engine, dann fügt sie den neuen Lauf ein, dann die Marke (word/Editor/Paragraph.js AddComment). */
const splitsForMarks = (win: CommentUndoWindow, changes: (Change | null)[], from: number, to: number) => {
  const { historyitem_ParaRun_OnStartSplit: START, historyitem_ParaRun_OnEndSplit: END } = win.AscDFH;
  const next = (after: number, isWanted: (change: Change | null | undefined) => boolean) => {
    const at = changes.slice(after, to).findIndex(isWanted);
    return at === -1 ? to : after + at;
  };
  return changes.slice(from, to).flatMap((change, index): Split[] => {
    if (change?.Type !== START) return [];
    const start = from + index;
    const split = next(start, (each) => each?.Type === END && each.NextRun === change.NextRun);
    const added = next(split, (each) => adds(each, (item) => item === change.NextRun));
    const isForMark = adds(changes[added + 1], (item) => item instanceof win.AscCommon.ParaComment);
    return isForMark && added + 1 < to
      ? [{ start, end: added + 1, runs: [change.GetClass(), change.NextRun] }]
      : [];
  });
};

export const keepCommentSplits = (win: CommentUndoWindow): void => {
  const history = win.AscCommon.CollaborativeEditing?.CoHistory;
  if (!history) return;
  const { GetReverseOwnChanges: reverse } = history;
  /** Eigenes, das schon zurückgenommen ist; die Engine merkt es sich nur bei Eingefügtem und Herausgenommenem. */
  const undone = new WeakSet<Change>();
  history.GetReverseOwnChanges = () => {
    const range = history.OwnRanges.at(-1);
    if (!range) return reverse.call(history);
    const changes = history.Changes as (Change | null)[];
    const from = range.Position;
    const to = from + range.Length;
    const splits = splitsForMarks(win, changes, from, to);
    const runs = new Set(splits.flatMap((split) => split.runs));
    // Auch wer einen Lauf nur am Rand teilt oder aus dem Absatz nimmt, etwa mit Enter, hat ihn geändert.
    const touchesRuns = (change: Change) =>
      runs.has(change.GetClass()) ||
      (change.IsContentChange() && change.Items?.some((item) => runs.has(item)) === true);
    // Eigenes danach ist schon zurückgenommen: Was noch gilt, ist von anderen.
    const isChangedSince = changes
      .slice(to)
      .some((change) => change && !change.IsReverted() && !undone.has(change) && touchesRuns(change));
    const kept = isChangedSince ? splits : [];
    changes.slice(from, to).forEach((change, index) => {
      const isKept = kept.some(({ start, end }) => from + index >= start && from + index < end);
      if (change && !isKept) undone.add(change);
    });
    if (!isChangedSince) return reverse.call(history);
    // Was dazwischen liegt, nimmt die Engine Stück für Stück zurück und rechnet dabei ein, was stehen bleibt.
    const starts = [from, ...splits.map(({ end }) => end)];
    const ends = [...splits.map(({ start }) => start), to];
    const pieces = starts.map((start, index) => ({ Position: start, Length: (ends[index] ?? to) - start }));
    history.OwnRanges.splice(-1, 1, ...pieces.filter(({ Length }) => Length > 0));
    return pieces.filter(({ Length }) => Length > 0).flatMap(() => reverse.call(history));
  };
};
