type Answer = (answer: { lock: unknown }) => void;

type LockApi = { CoAuthoringApi: { askLock(...args: unknown[]): void } };

/** Der Block, zu dem die Engine fragt: Sie zählt nur den ersten (common/docscoapi.js askLock). */
const blockOf = (ids: unknown): unknown => {
  const [first] = Array.isArray(ids) ? ids : [];
  return (first as { guid?: unknown } | undefined)?.guid ?? first;
};

/**
 * Nimmt auf, was gerade getippt wird, wenn das Relay nicht mehr antwortet: `takeOver(run)` beantwortet jede
 * Sperranfrage der Engine, die noch offen ist oder die `run` stellt, selbst mit Ja.
 *
 * Sonst nähme sie die Eingabe nicht an, solange sie noch auf eine Antwort wartet (pdf/src/document.js
 * Document_Is_SelectionLocked), oder zehn Sekunden später die letzte Änderung zurück, weil keine kam
 * (common/docscoapi.js askLock, word/Editor/CollaborativeEditing.js OnCallback_AskLock); eine Zelle schließt
 * sie erst mit der Antwort (cell/model/CollaborativeEditing.js onCallbackAskLock). Hat inzwischen jemand
 * anderes dort geschrieben, lässt das Relay die Engine nicht zurück (docs/internals/collaboration-saving.md).
 */
export const followLocks = ({ CoAuthoringApi: relay }: LockApi) => {
  const { askLock } = relay;
  const open = new Map<() => void, unknown>();
  /**
   * Wozu `takeOver` Ja sagte, während die Engine noch auf das Relay wartet: Dieselbe Frage verwirft sie nach der
   * Rückkehr ohne Antwort, bis ihre zehn Sekunden um sind.
   */
  const stillWaiting = new Map<unknown, () => void>();
  const state = { lost: false };
  relay.askLock = function (ids, answer) {
    if (typeof answer !== "function") return askLock.call(this, ids, answer);
    const isOpen = () => open.has(grant);
    const grant = () => {
      open.delete(grant);
      (answer as Answer)({ lock: ids });
    };
    const block = blockOf(ids);
    if (state.lost) return void open.set(grant, null);
    open.set(grant, block);
    if (stillWaiting.has(block)) return queueMicrotask(() => isOpen() && grant());
    askLock.call(this, ids, (...result: unknown[]) => {
      // Eine zweite Frage zum selben Block bekommt sofort einen Fehler; die erste wartet weiter.
      if (stillWaiting.get(block) === grant) stillWaiting.delete(block);
      if (!isOpen()) return;
      open.delete(grant);
      answer(...result);
    });
  };
  const grantOpen = () => {
    // Eine Antwort kann die nächste Frage auslösen; auch die steht dann hier.
    for (const [grant, block] of open) {
      if (block !== null && !stillWaiting.has(block)) stillWaiting.set(block, grant);
      grant();
    }
  };
  return {
    takeOver: (run: () => void): void => {
      state.lost = true;
      try {
        grantOpen();
        run();
        // Erst nach `run`: Die Engine sperrt sich gleich nach der Frage und erwartet die Antwort später.
        grantOpen();
      } finally {
        state.lost = false;
      }
    },
  };
};
