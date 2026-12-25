/** common/CollaborativeEditingBase.js: Solange sie gilt, lässt sich nichts bearbeiten. */
export type GlobalLock = { Get_GlobalLock(): boolean; Set_GlobalLock(isLocked: boolean): void };

type Answer = (...result: unknown[]) => void;

export type RelayApi = {
  /** common/docscoapi.js CDocsCoApi: fragt das Relay nach Sperren und meldet die Antwort. */
  CoAuthoringApi: { askLock(ids?: unknown, answer?: Answer): void };
  /** „Rückgängig“ sperrt ebenso und wartet, bis gespeichert ist (Document_Undo in Text und Präsentation). */
  forceSaveUndoRequest?: boolean;
};

/**
 * Ob die Engine auf eine Sperre vom Relay wartet. Die globale Sperre allein sagt das nicht: Sie gilt
 * auch in „Endgültig“, „Original“ und der Vorschau eines Serienbriefs, bis die Person umschaltet
 * (word/Editor/Document.js BeginViewModeInReview, Preview_MailMergeResult), und dort soll nichts warten.
 * Wer das Relay fragt, setzt sie gleich danach (OnEnd_CheckLock).
 */
export const followRelayLock = (
  api: RelayApi,
  lock: GlobalLock | undefined,
  onRelease: () => void,
): (() => boolean) => {
  if (!lock) return () => false;
  const state = { asking: false, waiting: false };
  const relay = api.CoAuthoringApi;
  const { askLock } = relay;
  relay.askLock = function (ids, answer) {
    state.asking = true;
    queueMicrotask(() => {
      state.asking = false;
    });
    askLock.call(this, ids, (...result) => {
      state.waiting = false;
      answer?.(...result);
      queueMicrotask(onRelease);
    });
  };
  const setLock = lock.Set_GlobalLock;
  lock.Set_GlobalLock = function (isLocked) {
    setLock.call(this, isLocked);
    // Bis zur Antwort: Eine Trennung sperrt zusätzlich und gibt nur das wieder frei (sync_EndAction).
    if (isLocked) state.waiting ||= state.asking;
    // Erst danach nimmt sie eine abgelehnte Eingabe zurück (OnCallback_AskLock).
    if (!isLocked) queueMicrotask(onRelease);
  };
  return () => lock.Get_GlobalLock() && (state.waiting || api.forceSaveUndoRequest === true);
};
