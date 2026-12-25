/** common/CollaborativeEditingBase.js: Solange sie gilt, lässt sich nichts bearbeiten. */
export type GlobalLock = { Get_GlobalLock(): boolean; Set_GlobalLock(isLocked: boolean): void };

export type Answer = (...result: unknown[]) => void;

export type RelayApi = {
  /** common/docscoapi.js CDocsCoApi: fragt das Relay nach Sperren und meldet die Antwort. */
  CoAuthoringApi: { askLock(ids?: unknown, answer?: Answer): void };
  /** „Rückgängig“ sperrt ebenso und wartet, bis gespeichert ist (Document_Undo in Text und Präsentation). */
  forceSaveUndoRequest?: boolean;
  isLongAction(): boolean;
  /** common/apiBase.js: die Antwort auf die Frage, ob sie speichern darf. */
  _onSaveCallback?(answer: unknown): void;
};

/** word/Editor/History.js: Es gelten die Schritte bis `Index`. */
export type StepHistory = { Points: unknown[]; readonly Index: number };

/** Was zu tun ist, wenn die Engine eine Sperre nicht bekommt, weil jemand anderes schneller war. */
type Refusals = {
  /** Was gerade fragt. */
  asking: () => KeyboardEvent | null;
  history: () => StepHistory | undefined;
  /** `isUndone`: ob die Engine den Schritt zurückgenommen hat. */
  onRefuse: (asked: KeyboardEvent, isUndone: () => boolean) => void;
  /** Ob die Absage schon feststeht, weil die Stelle nur in dieser Kopie frei ist (locked-text.ts). */
  isRefused?: (ids: unknown) => boolean;
};

/** So sagt die Engine selbst ab, was sie als gesperrt kennt: nie sofort (common/docscoapi.js askLock). */
const REFUSE_MS = 100;

/**
 * So sagt das Relay ab (apps/server collab/locks.ts) oder die Engine selbst, wenn sie den Absatz schon als
 * gesperrt kennt. „Timed out“ ist keine Absage: Danach sagte die Engine nur noch ab, bis das Relay sich meldet
 * (common/docscoapi.js askLock).
 */
const isRefusal = (answer: unknown) => {
  const { error } = (answer ?? {}) as { error?: unknown };
  return typeof error === "string" && (error.startsWith("Already locked") || error.endsWith("-lock"));
};

/**
 * Der erste Schritt nach der Frage: der, für den sie war. Dahinter kann noch einer stehen, etwa die Autokorrektur
 * nach Enter (word/Editor/Document.js controller_AddNewParagraph), und nur den nimmt die Engine dann zurück. Davor
 * fasst sie manchmal zwei Schritte zu einem zusammen (word/Editor/History.js CheckUnionLastPoints).
 */
export const stepAfter = (history: StepHistory | undefined) => {
  const at = history?.Index ?? -1;
  const last = history?.Points[at];
  return () => (history?.Points[at] === last ? history?.Points[at + 1] : history?.Points[at]);
};

/** Ob dieser Schritt später nicht mehr gilt. */
const undoneLater = (history: StepHistory | undefined, step: unknown) => () => {
  if (!history || step === undefined) return false;
  const at = history.Points.indexOf(step);
  return at === -1 || at > history.Index;
};

/**
 * Lässt die Engine nicht speichern, solange eine Änderung noch auf ihre Sperre wartet. Wer speichern will,
 * fragt danach nicht nach Sperren (common/docscoapi.js askLock): Die Änderung ginge ohne ihre Sperre hinaus,
 * und nach einer Absage nähme die Engine alles aus diesem Speichern zurück. Sie gibt die Erlaubnis dann
 * zurück wie bei einer langen Aktion und fragt später wieder; so lange übernimmt sie auch nichts von anderen.
 */
const saveAfterLock = (api: RelayApi, isWaiting: () => boolean): void => {
  const { _onSaveCallback: onAnswer, isLongAction } = api;
  if (!onAnswer) return;
  const state = { saving: false };
  api._onSaveCallback = (answer) => {
    state.saving = true;
    try {
      onAnswer.call(api, answer);
    } finally {
      state.saving = false;
    }
  };
  api.isLongAction = () => (state.saving && isWaiting()) || isLongAction.call(api);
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
  { asking, history, onRefuse, isRefused }: Refusals,
): (() => boolean) => {
  if (!lock) return () => false;
  const state = { asking: false, waiting: false };
  const relay = api.CoAuthoringApi;
  const { askLock } = relay;
  relay.askLock = function (ids, answer) {
    state.asking = true;
    const asked = asking();
    const askedFor = stepAfter(history());
    queueMicrotask(() => {
      state.asking = false;
    });
    const onAnswer: Answer = (...result) => {
      state.waiting = false;
      // Die Tabelle sperrt nicht und fragt, bevor sie etwas ändert: Dort ist nichts zurückzunehmen.
      const wasLocked = lock.Get_GlobalLock();
      const isUndone = undoneLater(history(), askedFor());
      answer?.(...result);
      if (asked && wasLocked && isRefusal(result[0])) onRefuse(asked, isUndone);
      queueMicrotask(onRelease);
    };
    if (isRefused?.(ids)) setTimeout(() => onAnswer({ error: "freed-lock" }), REFUSE_MS);
    else askLock.call(this, ids, onAnswer);
  };
  const setLock = lock.Set_GlobalLock;
  lock.Set_GlobalLock = function (isLocked) {
    setLock.call(this, isLocked);
    // Bis zur Antwort: Eine Trennung sperrt zusätzlich und gibt nur das wieder frei (sync_EndAction).
    if (isLocked) state.waiting ||= state.asking;
    // Erst danach nimmt sie eine abgelehnte Eingabe zurück (OnCallback_AskLock).
    if (!isLocked) queueMicrotask(onRelease);
  };
  saveAfterLock(api, () => state.waiting && lock.Get_GlobalLock());
  return () => lock.Get_GlobalLock() && (state.waiting || api.forceSaveUndoRequest === true);
};
