type Change = { change: string; user: string };

/**
 * Wo im Protokoll schon steht, was eine Engine noch einmal schickt; null, wenn es nie ankam. Reißt die
 * Verbindung, bevor sie das `unSaveLock` hat, schickt sie dieselben Änderungen nach dem Beitritt wieder
 * (`reSave`, sdkjs common/docscoapi.js _onServerClose, _reSaveChanges) und weiß nicht, ob sie ankamen.
 * Ein `deleteIndex`, der das erste Mal streicht, fehlt zu zweit (word/Editor/CollaborativeEditing.js
 * Send_Changes): Ohne diesen Vergleich stünde der Text bei allen anderen doppelt.
 */
export const resentAt = (log: readonly Change[], sent: readonly Change[]): number | null => {
  const user = sent[0]?.user;
  const last = log.findLastIndex((entry) => entry.user === user);
  const start = last + 1 - sent.length;
  if (user === undefined || start < 0) return null;
  return sent.every(({ change }, at) => {
    const held = log[start + at];
    return held?.user === user && held.change === change;
  })
    ? start
    : null;
};
