import { askForMergeLock, NOT_LOCKED } from "./pdf-append";
import type { PdfDocument } from "./pdf-types";

/** Die Arten der Änderungen, aus denen ein angehängtes PDF besteht (common/HistoryCommon.js). */
export type MergeChangeTypes = {
  historyitem_Pdf_Document_Start_Merge_Pages: number;
  historyitem_Pdf_Document_Part_Merge_Pages: number;
  historyitem_Pdf_Document_End_Merge_Pages: number;
  historyitem_PDF_Document_PagesContent: number;
};

/** pdf/src/history/documentChanges.js */
type Change = {
  Type: number;
  /** Nur EndMergePages: der Name der Datei. */
  MergeName?: string;
  /** Nur PagesContent: die Seiten. */
  Items?: unknown[];
};

/** common/collaborativeHistory.js: was schon gesendet ist, von allen; `OwnRanges` sind die eigenen Schritte. */
export type SentHistory = {
  Changes: Change[];
  OwnRanges: { Position: number; Length: number }[];
  /** Womit die Engine den letzten eigenen Schritt aufhebt, bei sich und bei den anderen. */
  GetReverseOwnChanges(): Change[];
};

/** common/commonDefines.js `c_oAscLockTypes`: kLockTypeMine */
const LOCKED_BY_ME = 2;

/**
 * Ob `names` die zuletzt angehängten Dateien sind. Die Engine vergibt einen Namen doppelt, wenn sie einen davor
 * ausgelassen hat, weil ein Feld schon so heißt (pdf/src/document.js private_GetNextMergeName); dann ist es nicht
 * sicher.
 */
const areLast = (names: (string | undefined)[], files: { mergeName: string }[]): boolean => {
  const all = files.map(({ mergeName }) => mergeName);
  const start = all.length - names.length;
  return names.every((name, index) => name !== undefined && all.indexOf(name) === start + index);
};

const lastOwnStep = ({ Changes, OwnRanges }: SentHistory): Change[] => {
  const range = OwnRanges.at(-1);
  return range ? Changes.slice(range.Position, range.Position + range.Length) : [];
};

/**
 * „Rückgängig“ zu zweit, wenn der letzte eigene Schritt ein PDF angehängt hat.
 *
 * Ein angehängtes PDF besteht für die Engine aus der Datei (pdf/src/history/documentChanges.js
 * CChangesPDFDocumentStart-, Part- und EndMergePages) und aus Seiten, die auf Stellen darin zeigen (`originIndex`).
 * Hebt sie das Anhängen auf, nimmt sie bei allen die Datei heraus, die zuletzt dazukam, gleich welche (EndMergePages
 * `Undo`: `mergedPagesData.pop()`, `UndoMergePages`). Hatte danach jemand anderes angehängt, war es dessen Datei: Die
 * Seite stand noch da, fehlte beim Speichern, und das nächste Anhängen rückte an ihre Stelle.
 *
 * Eine Datei weiter vorn kann die Engine nicht herausnehmen. Dann gehen nur die Seiten, wie bei „Seite löschen“, und
 * ihr Inhalt bleibt unsichtbar in der gespeicherten Datei. Ganz heraus kommt sie nur, wenn sicher ist, dass sie die
 * letzte ist: Dafür fragt „Rückgängig“ vorher nach der Sperre fürs Anhängen, damit im selben Moment niemand anhängt.
 */
export const undoOwnAppend = (types: MergeChangeTypes, doc: PdfDocument): void => {
  const { CollaborativeEditing: together, History, LocalHistory, locks } = doc;
  const { CoHistory: sent } = together;
  const files = new Set([
    types.historyitem_Pdf_Document_Start_Merge_Pages,
    types.historyitem_Pdf_Document_Part_Merge_Pages,
    types.historyitem_Pdf_Document_End_Merge_Pages,
  ]);
  const appended = (changes: Change[]) =>
    changes.filter(({ Type }) => Type === types.historyitem_Pdf_Document_End_Merge_Pages);
  const countPages = (changes: Change[]) =>
    changes
      .filter(({ Type }) => Type === types.historyitem_PDF_Document_PagesContent)
      .reduce((count, { Items }) => count + (Items?.length ?? 0), 0);

  /** Nimmt die Sperre von `DoUndo` zurück; das Relay gibt sie mit dem Speichern frei, das gerade läuft. */
  const takeLock = () => {
    const { Lock: lock } = locks.merge;
    if (lock.Get_Type() !== LOCKED_BY_ME) return false;
    lock.Set_Type(NOT_LOCKED, false);
    return true;
  };

  const reverse = sent.GetReverseOwnChanges;
  sent.GetReverseOwnChanges = () => {
    const step = lastOwnStep(sent);
    const names = appended(step).map(({ MergeName }) => MergeName);
    const reversed = reverse.call(sent);
    if (names.length === 0) return reversed;
    const isLast = areLast(names, doc.mergedPagesData);
    // Hat jemand anderes eine der Seiten gelöscht, kann diese Person sie noch zurückholen.
    const areAllHere = countPages(step) === countPages(reversed);
    return takeLock() && isLast && areAllHere ? reversed : reversed.filter(({ Type }) => !files.has(Type));
  };

  const undo = doc.DoUndo;
  doc.DoUndo = () => {
    const isSentStep = !History.Can_Undo() && !LocalHistory.Can_Undo() && !together.Is_SingleUser();
    const canAsk = isSentStep && !together.Get_GlobalLock() && appended(lastOwnStep(sent)).length > 0;
    if (!canAsk) return undo.call(doc);
    // Auch nach einer Absage: Dann gehen nur die Seiten.
    askForMergeLock(doc, () => undo.call(doc));
  };
};
