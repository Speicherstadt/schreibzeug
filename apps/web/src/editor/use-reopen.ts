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

/**
 * Das Vollbild einer Vorführung, auch bevor sie läuft, ein offener Dialog, ein Feld, in das jemand gerade tippt (der Dateiname, die Suche), oder ein Textfeld neben dem
 * Dokument mit Angefangenem, etwa ein Kommentar.
 */
const isInUse = (): boolean =>
  Boolean(document.fullscreenElement) ||
  document.querySelector("dialog[open], input:focus:not([type=checkbox], [type=radio])") !== null ||
  [...document.querySelectorAll("textarea")].some(({ value }) => value.trim() !== "");

/** So oft sieht `useReopenUnused` nach, ob Dialog und Textfeld wieder frei sind. */
const IN_USE_RETRY_MS = 300;

/** Dasselbe, aber erst, wenn auch neben dem Dokument nichts Angefangenes steht: Es verschwände mit dem Neuöffnen. */
export const useReopenUnused = (reopen: (() => void) | undefined, isHeldBack: boolean) => {
  useEffect(() => {
    if (!reopen || isHeldBack) return;
    if (!isInUse()) return reopen();
    const timer = setInterval(() => {
      if (isInUse()) return;
      clearInterval(timer);
      reopen();
    }, IN_USE_RETRY_MS);
    return () => clearInterval(timer);
  }, [isHeldBack, reopen]);
};
