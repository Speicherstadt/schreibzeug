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

/** Aus dem Rahmen des Texteditors (WordWindow). */
export type JoinWindow = {
  AscCommon: {
    changestype_Remove: number;
    changestype_Delete: number;
    /** common/TableId.js */
    g_oTableId: { Get_ById(id: unknown): { Lock?: { Is_Locked(): boolean } } | null };
    History: StepHistory;
  };
};

export type JoiningDocument = { Document_Is_SelectionLocked: CheckLocked };

type JoinApi = LockedTextApi & {
  CoAuthoringApi: RelayApi["CoAuthoringApi"];
  WordControl: { m_oLogicDocument: JoiningDocument };
};

export const lockJoinedParagraphs = ({ AscCommon: common }: JoinWindow, api: JoinApi): void => {
  const { CoAuthoringApi: relay } = api;
  const text = api.WordControl.m_oLogicDocument;
  const { askLock } = relay;
  const { Document_Is_SelectionLocked: checkLocked } = text;
  const keys = new Map([
    [common.changestype_Remove, "Backspace"],
    [common.changestype_Delete, "Delete"],
  ] as const);
  const state = { joining: false };
  /**
   * Das Relay sagt auch dann zu, wenn die andere Person den Absatz schon geändert und die Sperre mit ihrem Speichern
   * zurückgegeben hat. Hier gilt er aber noch als ihrer, bis ihre Änderung übernommen ist (word/api.js
   * onLocksReleased). Und bei mehreren Absätzen sieht die Engine nur nach, wer den ersten hält (common/docscoapi.js
   * _onGetLock).
   */
  const holdsOther = (ids: unknown) =>
    Array.isArray(ids) && ids.some((id) => common.g_oTableId.Get_ById(id)?.Lock?.Is_Locked());

  relay.askLock = (ids, answer) => {
    if (!state.joining) {
      askLock.call(relay, ids, answer);
      return;
    }
    const step = stepAfter(common.History);
    const onAnswer: Answer = (result) => {
      const { error } = (result ?? {}) as { error?: unknown };
      const refusal = error ? result : holdsOther(ids) && { error: "joined-lock" };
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
