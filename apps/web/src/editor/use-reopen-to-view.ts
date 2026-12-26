import { useEffect } from "react";

/**
 * Öffnet die Datei zum Ansehen neu, sobald die Person sie nur noch ansehen darf (edit-page.tsx). Nicht, solange
 * ungespeicherter Text nur noch hier steht und jemand darüber entscheidet: Ist die Engine ausgefallen, öffnet erst
 * „Neu laden“ neu, und wer gerade geht, beantwortet erst die Rückfrage (use-leave-after-save.ts). Mit dem Neuöffnen
 * verschwände sie, und der Weg hinaus wäre vergessen.
 */
export const useReopenToView = (
  reopen: (() => void) | undefined,
  { failed, isLeaving }: { failed: boolean; isLeaving: boolean },
) => {
  const isHeldBack = failed || isLeaving;
  useEffect(() => {
    if (!isHeldBack) reopen?.();
  }, [isHeldBack, reopen]);
};
