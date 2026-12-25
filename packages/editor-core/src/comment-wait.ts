import type { GlobalLock } from "./relay-lock";

/**
 * Lässt Befehle an Kommentaren warten, solange die Engine nichts bearbeiten lässt, etwa während sie Änderungen
 * anderer einspielt. Sie lehnte sie sonst ohne Hinweis ab, und die Antwort war weg (word/Editor/Document.js
 * CanPerformAction; slide/Editor/Format/Presentation.js, pdf/src/document.js Document_Is_SelectionLocked).
 *
 * Es wartet der Befehl, nicht der Aufruf der Engine: Der enthält den ganzen Kommentar und nähme eine Antwort
 * weg, die inzwischen von anderen kam. Die Sperre gibt es erst, wenn das Dokument lädt (initCollaborativeEditing).
 */
export const waitForUnlock = (
  getLock: () => GlobalLock | undefined,
  isLocked = (lock: GlobalLock) => lock.Get_GlobalLock(),
): ((run: () => void) => void) => {
  const waiting: (() => void)[] = [];
  const followed = new WeakSet<GlobalLock>();
  const follow = (lock: GlobalLock) => {
    if (followed.has(lock)) return;
    followed.add(lock);
    const setLock = lock.Set_GlobalLock;
    lock.Set_GlobalLock = function (isLocking) {
      setLock.call(this, isLocking);
      // Erst nach dem Schritt, der sie freigibt.
      if (!isLocking) queueMicrotask(() => flush(lock));
    };
  };
  const flush = (lock: GlobalLock) => {
    while (!isLocked(lock)) {
      const run = waiting.shift();
      if (!run) return;
      try {
        run();
      } catch (error) {
        // Sonst wartete alles Weitere, bis die Engine wieder einmal etwas freigibt.
        reportError(error);
      }
    }
  };
  return (run) => {
    const lock = getLock();
    // Auch hinter dem, was schon wartet, damit die Reihenfolge bleibt.
    if (!lock || (!isLocked(lock) && waiting.length === 0)) return run();
    follow(lock);
    waiting.push(run);
  };
};
