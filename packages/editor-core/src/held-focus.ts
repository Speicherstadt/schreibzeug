/** Der Fokus, während Zurückgehaltenes an die Engine geht (held-input.ts), und nach einem Klick, der wartet. */

import { rememberView, type ScrolledApi } from "./held-view";

export type FocusApi = ScrolledApi & {
  getFocusElement(): HTMLElement;
  /** Ob sie Eingaben annimmt; `isFromInput` lässt den Fokus, wo er ist. Nur die Tabelle hat eigene Felder im Rahmen. */
  asc_enableKeyEvents?(isEnabled: boolean, isFromInput: true): void;
};

type Bar = HTMLElement | null | undefined;

/** Ein Feld wie der Zellbezug der Tabelle; das Blatt selbst ist keins. */
export const isField = (target: EventTarget | null) => (target as Element | null)?.nodeName === "INPUT";

/**
 * Lässt die Engine ihr Eingabefeld nicht fokussieren, wenn der Fokus inzwischen woanders ist: Sie tut
 * es nach Enter und vielen anderen Tasten (common/text_input2.js clear).
 */
export const keepingFocus = (
  { document }: Pick<Window, "document">,
  api: FocusApi,
  bar: Bar,
  run: (takeInput: () => void) => void,
): void => {
  const field = api.getFocusElement();
  const { activeElement } = document;
  // Steht er im Zellbezug oder in der Leiste, nähme die Tabelle keinen Text an und verwürfe ihn
  // (common/text_input2.js, „focus“).
  const isInField = () =>
    document.activeElement !== field &&
    (isField(document.activeElement) || (Boolean(bar) && document.activeElement === bar));
  // Vor jeder Eingabe neu: Nach Rücktaste und Pfeilen fokussiert die Engine ihr Eingabefeld, die Leiste holt den Fokus
  // zurück (cell-focus.ts), und das schaltet die Eingabe wieder ab.
  const takeInput = () => {
    if (isInField()) api.asc_enableKeyEvents?.(true, true);
  };
  // Aus der Formelleiste holt sie ihn nach Enter zu Recht zurück.
  const isElsewhere = !document.hasFocus() || (activeElement !== field && activeElement !== bar);
  if (isElsewhere) field.focus = () => {};
  try {
    run(takeInput);
  } finally {
    Reflect.deleteProperty(field, "focus");
    if (isInField()) api.asc_enableKeyEvents?.(false, true);
  }
};

/** So beginnt eine Formel (cell/view/CellEditorView.js `_isFormula`); ein Klick setzt in sie einen Bezug ein. */
const isFormula = (bar: Bar) => Boolean(bar && "value" in bar && /^[=+-]/.test(String(bar.value)));

/** Stellt einen Klick mit `later` zurück und setzt den Fokus dorthin, wohin gehört, was danach getippt wird. */
export const holdPress = (
  { document }: Pick<Window, "document">,
  api: FocusApi,
  bar: Bar,
  { target, replay }: { target: EventTarget | null; replay: () => void },
  later: (run: () => void) => void,
): void => {
  if (bar && target === bar) {
    later(() => {
      // Erst der Fokus öffnet die Zelle in der Leiste (cell/view/WorkbookView.js); er schaltet die Eingabe ab. Ist die
      // Person inzwischen in einem anderen Feld, bleibt er dort, und die Engine bekommt nur das Ereignis.
      if (document.hasFocus() && !isField(document.activeElement)) bar.focus();
      else bar.dispatchEvent(new Event("focus"));
      api.asc_enableKeyEvents?.(true, true);
      replay();
    });
    // Was bis dahin getippt wird, wartet im Eingabefeld der Engine und steht nicht im Zellbezug.
    if (isField(document.activeElement)) api.getFocusElement().focus();
    return;
  }
  const showView = rememberView(api);
  later(() => {
    showView();
    replay();
  });
  // Zur geklickten Zelle, nicht in den Zellbezug oder die Zelle davor. Erst jetzt: Wartet nichts, holt die Leiste den
  // Fokus zurück (cell-focus.ts).
  const { activeElement } = document;
  if (isField(activeElement) || (bar && activeElement === bar && !isFormula(bar)))
    api.getFocusElement().focus();
};
