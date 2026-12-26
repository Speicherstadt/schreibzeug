import { fallsOnParagraphs, type LockedTextApi } from "./locked-text";
import { type Answer, type RelayApi, type StepHistory, stepAfter } from "./relay-lock";

/*
 * Absätze verbinden und wegnehmen, zu zweit (#658).
 *
 * Rücktaste und Entf fragen im schnellen Modus nach keiner Sperre (word/Editor/Document.js OnKeyDown,
 * `DontLockInFastMode`), auch nicht, wenn sie einen Absatz aus dem Dokument nehmen. Verbindet eine Person den
 * ersten mit dem zweiten, wandert dessen Text in den ersten, und der zweite geht; löscht die andere im selben
 * Moment den ersten, geht auch der. Den Text beider hat dann niemand mehr, und waren es die einzigen Absätze, ist
 * das Dokument innen leer: Die Engine wirft bei jedem Schritt danach.
 *
 * Deshalb fragen sie hier dafür wie Enter: Eine Person bekommt die Absätze, und die Engine der anderen nimmt ihre
 * Taste zurück. Buchstaben löschen fragt weiter nicht.
 */

type CheckLocked = (type: number, data?: unknown, isFreeInFastMode?: boolean, ...rest: unknown[]) => boolean;

type Lockable = { Lock?: { Is_Locked(): boolean; Set_Type(type: number, redraw: boolean): void } };

/** common/docscoapi.js `_locks`: Die Sperre gehört beim Relay dieser Engine. */
const ACQUIRED = 2;

/** Aus dem Rahmen des Texteditors (WordWindow). */
export type LockWindow = {
  AscCommon: {
    /** common/commonDefines.js */
    c_oAscLockTypes: { kLockTypeMine: number };
    /** common/TableId.js */
    g_oTableId: { Get_ById(id: unknown): Lockable | null };
    /** common/CollaborativeEditingBase.js: Was hier steht, gibt die Engine mit dem nächsten Speichern zurück. */
    CollaborativeEditing: { Add_Unlock2(item: Lockable): void };
  };
};

export type JoinWindow = LockWindow & {
  AscCommon: { changestype_Remove: number; changestype_Delete: number; History: StepHistory };
};

export type LockRelay = RelayApi["CoAuthoringApi"] & {
  _CoAuthoringApi?: { _locks: Record<string, { state: number } | undefined> };
};

export type JoiningDocument = { Document_Is_SelectionLocked: CheckLocked };

type JoinApi = LockedTextApi & {
  CoAuthoringApi: LockRelay;
  WordControl: { m_oLogicDocument: JoiningDocument };
};

/** Was an einer Antwort des Relays zu den Sperren fehlt, wenn die Engine sie sich selbst ansieht. */
export const createLockAnswers = (common: LockWindow["AscCommon"], relay: LockRelay) => ({
  /**
   * Das Relay sagt auch dann zu, wenn die andere Person den Absatz schon geändert und die Sperre mit ihrem Speichern
   * zurückgegeben hat. Hier gilt er aber noch als ihrer, bis ihre Änderung übernommen ist (word/api.js
   * onLocksReleased). Und bei mehreren Absätzen sieht die Engine nur nach, wer den ersten hält (common/docscoapi.js
   * _onGetLock).
   */
  holdsOther: (ids: unknown): boolean =>
    Array.isArray(ids) && ids.some((id) => common.g_oTableId.Get_ById(id)?.Lock?.Is_Locked()),

  /**
   * Das Relay gibt von mehreren Absätzen die freien auch dann, wenn einer jemand anderem gehört. Nach einer Absage
   * vergisst die Engine sie: Sie blieben für die anderen gesperrt, und sie selbst bekäme sie nicht noch einmal
   * (common/docscoapi.js askLock). So merkt sie sie sich wie nach einer Zusage (word/Editor/CollaborativeEditing.js
   * private_LockByMe) und gibt sie zurück, auch wenn sie nichts zu senden hat.
   */
  keepGranted: (ids: unknown): void => {
    for (const id of Array.isArray(ids) ? ids : []) {
      const item = common.g_oTableId.Get_ById(id);
      if (!item?.Lock || relay._CoAuthoringApi?._locks[id]?.state !== ACQUIRED) continue;
      // Ist die Änderung der anderen Person noch nicht übernommen, muss er hier so lange als ihrer gelten.
      if (!item.Lock.Is_Locked()) item.Lock.Set_Type(common.c_oAscLockTypes.kLockTypeMine, true);
      common.CollaborativeEditing.Add_Unlock2(item);
    }
  },
});

export const lockJoinedParagraphs = ({ AscCommon: common }: JoinWindow, api: JoinApi): void => {
  const { CoAuthoringApi: relay } = api;
  const text = api.WordControl.m_oLogicDocument;
  const { askLock } = relay;
  const { Document_Is_SelectionLocked: checkLocked } = text;
  const { holdsOther, keepGranted } = createLockAnswers(common, relay);
  const keys = new Map([
    [common.changestype_Remove, "Backspace"],
    [common.changestype_Delete, "Delete"],
  ] as const);
  const state = { joining: false };

  relay.askLock = (ids, answer) => {
    if (!state.joining) {
      askLock.call(relay, ids, answer);
      return;
    }
    const step = stepAfter(common.History);
    const onAnswer: Answer = (result) => {
      const { error } = (result ?? {}) as { error?: unknown };
      const refusal = error ? result : holdsOther(ids) && { error: "joined-lock" };
      // Die weiteren Absätze derselben Antwort liest die Engine erst danach.
      if (refusal) queueMicrotask(() => keepGranted(ids));
      // Hat die Taste nichts geändert, nähme die Engine den Schritt davor zurück.
      answer?.(refusal && step() === undefined ? {} : refusal || result);
    };
    askLock.call(relay, ids, onAnswer);
  };
  text.Document_Is_SelectionLocked = (type, data, isFreeInFastMode, ...rest) => {
    const key = keys.get(type);
    state.joining = isFreeInFastMode === true && key !== undefined && fallsOnParagraphs(api, key);
    try {
      return checkLocked.call(text, type, data, isFreeInFastMode && !state.joining, ...rest);
    } finally {
      state.joining = false;
    }
  };
};
