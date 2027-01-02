import { type KeyboardEvent, useCallback, useRef } from "react";

/** So lange darf keine Taste kommen, bis die nächste der Frage gilt: länger als zwischen zwei Anschlägen im Fluss. */
const PAUSE_MS = 700;

/** Tasten, die weder tippen noch antworten. */
const isNeutral = (key: string) => /^(F\d+|Shift|Control|Alt|AltGraph|Meta|CapsLock)$/.test(key);

/** Ein Zeichen und das Löschen sind nie eine Antwort; die Leertaste drückt dagegen Knöpfe. */
const isWriting = (key: string) =>
  (key.length === 1 && key !== " ") || key === "Backspace" || key === "Delete";

/** Das einzige Kürzel, das wie ein Zeichen zählt: Auch mit Strg+V, Tab, Strg+V, Enter füllt man Zellen. */
const isPasting = ({ ctrlKey, metaKey, key }: KeyboardEvent) =>
  (ctrlKey || metaKey) && key.toLowerCase() === "v";

/**
 * Für einen Dialog, der von selbst kommt, vielleicht mitten ins Tippen (dialog.tsx `uninvited`). Er nimmt Tasten erst
 * an, wenn kurz niemand getippt hat: Sonst beantwortete ihn, wer in einer Tabelle „25, Tab, 7, Enter“ weitertippt, und
 * eine Ziffer wechselte in Kontext das Modul (embed/bridge.tsx). Auf ein Tab zu warten, reichte nicht: In der Tabelle
 * gehört es zum Tippen, und nur die Pause unterscheidet es von einem bewussten. Mit jedem Zeichen beginnt sie neu, denn
 * beim Abtippen sieht man zwischendurch aufs Blatt. Und es nimmt den Fokus vom Knopf: Wer langsamer tippt, als die
 * Pause lang ist, drückte ihn sonst mit dem nächsten Enter. Ein Klick in den Dialog sagt, dass die Person ihn gesehen
 * hat.
 */
export const useTypingPause = () => {
  const quietUntil = useRef(0);
  const wait = useCallback(() => {
    quietUntil.current = performance.now() + PAUSE_MS;
  }, []);
  const settle = useCallback(() => {
    quietUntil.current = 0;
  }, []);
  const swallow = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (isNeutral(event.key)) return;
    const isShortcut = event.ctrlKey || event.metaKey || event.altKey;
    const isText = isShortcut ? isPasting(event) : isWriting(event.key);
    if (!isText && event.timeStamp >= quietUntil.current) return;
    // Escape gehört selten zum Tippen: Wer es ungeduldig wiederholt, kommt so nach spätestens 0,7 s hinaus.
    if (event.key !== "Escape") quietUntil.current = event.timeStamp + PAUSE_MS;
    if (isText) event.currentTarget.focus();
    // Ein Kürzel gilt trotzdem.
    if (isShortcut) return;
    event.preventDefault();
    event.stopPropagation();
  }, []);
  return { wait, settle, swallow };
};
