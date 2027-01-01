import { useEffect } from "react";

/**
 * Öffnet die Datei neu, sobald `reopen` gesetzt ist: zum Ansehen, wenn die Person sie nur noch ansehen darf, oder die
 * Version, die an ihre Stelle trat (edit-page.tsx). Nicht, solange ungespeicherter Text nur noch hier steht und jemand
 * darüber entscheidet (`isHeldBack`): Ist die Engine ausgefallen, öffnet erst „Neu laden“ neu, und wer gerade geht,
 * beantwortet erst die Rückfrage (use-leave-after-save.ts). Mit dem Neuöffnen verschwände sie, und der Weg hinaus
 * wäre vergessen.
 */
export const useReopen = (reopen: (() => void) | undefined, isHeldBack: boolean) => {
  useEffect(() => {
    if (!isHeldBack) reopen?.();
  }, [isHeldBack, reopen]);
};
