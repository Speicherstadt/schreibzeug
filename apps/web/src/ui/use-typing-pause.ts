import { type KeyboardEvent, useCallback, useRef } from "react";

/** So lange darf keine Taste kommen, bis die nächste der Frage gilt: länger als zwischen zwei Anschlägen im Fluss. */
const PAUSE_MS = 700;

/**
 * Für einen Dialog, der von selbst kommt, vielleicht mitten ins Tippen (dialog.tsx `uninvited`). Er nimmt Tasten erst
 * an, wenn kurz niemand getippt hat: Sonst beantwortete ihn, wer in einer Tabelle „25, Tab, 7, Enter“ weitertippt,
 * und eine Ziffer wechselte in Kontext das Modul (embed/bridge.tsx). Auf ein Tab zu warten, reichte nicht: In der
 * Tabelle gehört es zum Tippen, und nur die Pause unterscheidet es von einem bewussten. Tastenkürzel mit Strg, Alt
 * oder ⌘ gehen durch, und ein Klick in den Dialog sagt, dass die Person ihn gesehen hat.
 */
export const useTypingPause = () => {
  const quietUntil = useRef(0);
  const wait = useCallback(() => {
    quietUntil.current = performance.now() + PAUSE_MS;
  }, []);
  const settle = useCallback(() => {
    quietUntil.current = 0;
  }, []);
  const swallow = useCallback(
    (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.timeStamp >= quietUntil.current) return settle();
      event.preventDefault();
      event.stopPropagation();
      // Escape gehört selten zum Tippen: Wer es ungeduldig wiederholt, kommt so nach spätestens 0,7 s hinaus.
      if (event.key !== "Escape") quietUntil.current = event.timeStamp + PAUSE_MS;
    },
    [settle],
  );
  return { wait, settle, swallow };
};
