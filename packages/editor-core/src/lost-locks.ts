type Answer = (answer: { lock: unknown }) => void;

type LockApi = { CoAuthoringApi: { askLock(...args: unknown[]): void } };

/**
 * Nimmt auf, was gerade getippt wird, wenn das Relay nicht mehr antwortet: `takeOver(run)` beantwortet jede
 * Sperranfrage der Engine, die noch offen ist oder die `run` stellt, selbst mit Ja.
 *
 * Sonst nähme sie die Eingabe nicht an, solange sie noch auf eine Antwort wartet (pdf/src/document.js
 * Document_Is_SelectionLocked), oder zehn Sekunden später die letzte Änderung zurück, weil keine kam
 * (common/docscoapi.js askLock, word/Editor/CollaborativeEditing.js OnCallback_AskLock); eine Zelle schließt
 * sie erst mit der Antwort (cell/model/CollaborativeEditing.js onCallbackAskLock). Hat inzwischen jemand
 * anderes dort geschrieben, lässt das Relay die Engine nicht zurück (docs/collaboration.md).
 */
export const followLocks = ({ CoAuthoringApi: relay }: LockApi) => {
  const { askLock } = relay;
  const open = new Set<() => void>();
  const state = { lost: false };
  relay.askLock = function (ids, answer) {
    if (typeof answer !== "function") return askLock.call(this, ids, answer);
    const isOpen = () => open.has(grant);
    const grant = () => {
      open.delete(grant);
      (answer as Answer)({ lock: ids });
    };
    open.add(grant);
    if (state.lost) return;
    askLock.call(this, ids, (...result: unknown[]) => {
      if (!isOpen()) return;
      open.delete(grant);
      answer(...result);
    });
  };
  const grantOpen = () => {
    // Eine Antwort kann die nächste Frage auslösen; auch die steht dann hier.
    for (const grant of open) grant();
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
