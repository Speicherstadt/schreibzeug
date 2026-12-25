type Change = { change: string; user: string };

export type Resent = {
  user: string;
  changes: readonly Change[];
  /** Ab wo es das Protokoll kürzt, wenn es das tut (ein Rückgängig, oder wer allein ist). */
  deleteIndex: number | null;
  /** Ob der Engine zu ihrem letzten Speichern die Antwort fehlt (save-lock.ts `noteUnanswered`). */
  unanswered: boolean;
};

/**
 * Wo im Protokoll schon steht, was eine Engine noch einmal schickt; null, wenn es nie ankam. Reißt die
 * Verbindung, bevor sie die Antwort hat, schickt sie nach dem Beitritt den Teil ohne Antwort wieder
 * (`reSave` 2, sdkjs common/docscoapi.js _onServerClose, _reSaveChanges) und weiß nicht, ob er ankam.
 *
 * Es sind ihre neuesten Änderungen; was andere danach schrieben, zählt nicht. Der gleiche Text reicht
 * nicht: Zweimal „Entf“ vor gleichen Buchstaben sind zwei gleiche Änderungen. Mit `deleteIndex` steht die
 * Stelle fest, und noch einmal kürzen und anhängen ergäbe dasselbe. Zu zweit fehlt er
 * (word/Editor/CollaborativeEditing.js Send_Changes); dann zählt, ob ihr eine Antwort fehlt.
 */
export const arrivedAt = (
  log: readonly Change[],
  { user, changes, deleteIndex, unanswered }: Resent,
): number | null => {
  const lastOwn = log.findLastIndex((entry) => entry.user === user);
  const start = deleteIndex ?? (unanswered && changes.length > 0 ? lastOwn + 1 - changes.length : -1);
  if (start < 0 || lastOwn >= start + changes.length) return null;
  return changes.every(({ change }, at) => {
    const held = log[start + at];
    return held?.user === user && held.change === change;
  })
    ? start
    : null;
};
