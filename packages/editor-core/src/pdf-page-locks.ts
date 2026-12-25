type Undoable = { prototype: { CreateReverseChange(): object | null } };

/** common/HistoryCommon.js: die Klasse einer Änderung zu ihrer Art. */
export type PageLockChanges = {
  AscDFH: {
    historyitem_PDF_Document_PageLocks: number;
    historyitem_PDF_PropLocker_ObjectId: number;
    changesFactory: Record<number, Undoable | undefined>;
  };
};

/**
 * Eine Seite behält ihre Sperren, auch wenn jemand zu zweit zurücknimmt, dass es sie gibt.
 *
 * Die Engine legt sie mit der Seite an (pdf/src/viewer.js CPageInfo `SetLocks`) und setzt sie mit ihr zurück auf
 * null (pdf/src/history/documentChanges.js CChangesPDFDocumentPageLocks `CreateReverseChange`). Hat inzwischen jemand
 * anderes die Seite gelöscht oder verschoben, bleibt oder kommt sie trotzdem: Wer sie danach zeichnet, fragt nach
 * ihren Sperren (pdf/src/viewer.js `IsDeleteLock`), und die Engine fällt bei allen aus. Ohne die Seite stören
 * die Sperren nicht, und dieselbe Seite bekommt keine neuen.
 */
export const keepPageLocks = ({ AscDFH }: PageLockChanges): void => {
  const { changesFactory } = AscDFH;
  for (const type of [
    AscDFH.historyitem_PDF_Document_PageLocks,
    // Zu welcher Seite die Sperre gehört; danach sucht die Engine sie (pdf/api.js onLocksAcquired).
    AscDFH.historyitem_PDF_PropLocker_ObjectId,
  ]) {
    const change = changesFactory[type]?.prototype;
    // Ohne Gegenänderung lässt „Rückgängig“ zu zweit sie aus (common/collaborativeHistory.js GetReverseOwnChanges).
    if (change) change.CreateReverseChange = () => null;
  }
};
