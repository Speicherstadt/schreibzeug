/** common/collaborativeHistory.js: der gemeinsame Verlauf, aus dem „Rückgängig“ zu zweit das Eigene nimmt. */
export type SharedHistory = {
  /** Was im Dokument steht, von allen, in der Reihenfolge des Protokolls. */
  Changes: unknown[];
  /** Wo darin Eigenes liegt: je Senden ein Bereich. */
  OwnRanges: { Position: number; Length: number }[];
  /** Wo das beginnt, was jemand allein gesendet hat; `deleteIndex` zählt ab hier. */
  SyncIndex: number;
  AddOwnChanges(changes: unknown[], deleteIndex: number | null): void;
};

/** common/docscoapi.js */
export type SendingRelay = {
  /** Nur beim Wechsel von allein zu mehreren mit einem `deleteIndex` (common/apiBase.js `_unlockDocument`). */
  unLockDocument(
    isSave: boolean,
    canUnlock: boolean,
    deleteIndex?: number | null,
    releaseLocks?: boolean,
  ): void;
};

/** Der eigene Verlauf (cell/model/History.js, word/Editor/History.js), soweit er sich merkt, was gesendet ist. */
export type SentHistory = {
  /** Bis zu welchem Schritt gesendet ist; daraus wird der `deleteIndex`. */
  SavedIndex: number | null;
  /** Vergisst beim Wechsel zu mehreren die gesendeten Schritte. */
  RemovePointsByDeleteIndex(): void;
};

/** Kürzt den gemeinsamen Verlauf auf `end` Änderungen, auch die Bereiche mit Eigenem. */
const cut = (history: SharedHistory, end: number): void => {
  if (end >= history.Changes.length) return;
  history.Changes.length = end;
  history.OwnRanges = history.OwnRanges.filter(({ Position }) => Position < end);
  for (const range of history.OwnRanges) range.Length = Math.min(range.Length, end - range.Position);
};

/**
 * Wer allein etwas Gesendetes zurücknimmt, kürzt damit das Protokoll (`deleteIndex`). Den gemeinsamen Verlauf
 * zieht die Engine dabei nicht richtig nach:
 *
 * - Beim nächsten Senden kürzt sie nur die Änderungen, nicht die Bereiche mit Eigenem (common/
 *   collaborativeHistory.js `AddOwnChanges`, dort als TODO). Kommt jemand dazu und schreibt, landet das auf
 *   den alten Plätzen, und „Rückgängig“ löschte bei allen, was die andere Person geschrieben hatte.
 * - Kommt jemand vor dem nächsten Senden dazu, kürzt sie gar nichts (common/apiBase.js `_unlockDocument`), und
 *   „Rückgängig“ nahm das schon Zurückgenommene noch einmal zurück.
 *
 * Deshalb kürzt der Editor vorher beides so weit wie das Protokoll.
 *
 * In einer Tabelle hält die Engine nach dem Wechsel zu mehreren außerdem das Zurückgenommene noch für gesendet
 * und kürzt beim nächsten Senden ein zweites Mal, dann um alles, was sie allein gesendet hatte
 * (cell/model/History.js `RemovePointsByDeleteIndex`; word/Editor/History.js setzt dort `SavedIndex` auf null).
 * Wer danach dazukam, sah das nicht mehr.
 */
export const forgetCutChanges = (
  api: { CoAuthoringApi: SendingRelay },
  editing: { CoHistory: SharedHistory } | undefined,
  sent: SentHistory | undefined,
): void => {
  if (!editing || !sent) return;
  const { CoHistory: history } = editing;
  const { CoAuthoringApi: relay } = api;
  const { AddOwnChanges: add } = history;
  const { unLockDocument: unlock } = relay;
  const cutAt = (deleteIndex: number | null | undefined) => {
    if (typeof deleteIndex === "number") cut(history, history.SyncIndex + deleteIndex);
  };
  history.AddOwnChanges = (changes, deleteIndex) => {
    cutAt(deleteIndex);
    add.call(history, changes, deleteIndex);
  };
  relay.unLockDocument = (isSave, canUnlock, deleteIndex, releaseLocks) => {
    cutAt(deleteIndex);
    unlock.call(relay, isSave, canUnlock, deleteIndex, releaseLocks);
  };
  const { RemovePointsByDeleteIndex: remove } = sent;
  sent.RemovePointsByDeleteIndex = () => {
    remove.call(sent);
    sent.SavedIndex = null;
  };
};
