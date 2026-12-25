import type { Queue } from "./held-input";
import { again, isComposingKey, isModifier, mayWrite } from "./held-keys";

/** Diese Tasten beenden die Eingabe; mit Alt fügt Enter eine Zeile ein. */
const endsEditing = ({ key, altKey }: KeyboardEvent) => ["Enter", "Tab", "Escape"].includes(key) && !altKey;

/**
 * In der Formelleiste der Tabelle schreibt der Browser selbst, und die Engine übernimmt den ganzen Text, sobald die
 * Schrift da ist (cell/view/CellEditorView.js _onInputTextArea). Verloren ging er, wenn vorher das Enter kam: Sie
 * schloss die Zelle mit dem Stand von davor. Deshalb wartet hier erst die Taste, die die Eingabe beendet, und alles
 * danach; das gehört schon in die nächste Zelle und geht an das Eingabefeld der Engine (held-input.ts).
 */
export const holdFormulaBar = (
  win: Pick<Window, "addEventListener">,
  queue: Queue,
  bar: HTMLElement,
  isLoading: () => boolean,
  api: { getFocusElement(): HTMLElement; asc_getCellEditMode?(): boolean },
): void => {
  /** Lehnt die Engine die Eingabe ab, etwa eine falsche Formel, geht es in der Leiste weiter. */
  const finish = (event: KeyboardEvent) => () => {
    bar.dispatchEvent(again("keydown", event));
    if (api.asc_getCellEditMode?.()) bar.focus();
  };
  win.addEventListener(
    "keydown",
    (event) => {
      if (event.target !== bar || event.defaultPrevented || !queue.isHolding()) return;
      // Auch das Enter, das nur ein Wort der Eingabemethode bestätigt: Die Eingabe geht danach weiter.
      if (isModifier(event) || isComposingKey(event)) return;
      const isFirst = !queue.hasWaiting();
      if (isFirst && !(isLoading() && endsEditing(event))) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (isFirst) {
        queue.push({ type: "command", run: finish(event) });
        // Was Eingabemethoden und Bildschirmtastaturen danach schreiben, meldet keine Taste: Es stünde sonst in der Leiste.
        api.getFocusElement().focus();
      } else {
        queue.push({ type: "key", event });
        if (mayWrite(event)) queue.write({ removed: 0, text: event.key });
      }
    },
    true,
  );
};
