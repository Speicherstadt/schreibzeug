/** Tasten, die warten müssen (held-input.ts, held-formula-bar.ts): welche das sind und wie sie später kommen. */

/** Umschalttasten allein: Sie bewirken nichts, und jede Taste danach nennt sie selbst. */
export const isModifier = ({ key }: KeyboardEvent) =>
  ["Control", "Shift", "Alt", "AltGraph", "Meta"].includes(key);

/** Ob der Browser zu der Taste Text schreiben kann; Strg+Alt ist unter Windows AltGr. */
export const mayWrite = ({ key, ctrlKey, metaKey, altKey }: KeyboardEvent) =>
  [...key].length === 1 && !metaKey && (!ctrlKey || altKey);

/** Tasten einer Eingabemethode oder Bildschirmtastatur; was sie bedeuten, sagt erst die Komposition. */
export const isComposingKey = (event: KeyboardEvent) =>
  event.isComposing || event.key === "Process" || event.key === "Unidentified" || event.key === "Dead";

/** Dieselbe Taste noch einmal: Ein Ereignis, das schon lief, lässt sich nicht erneut auslösen. */
export const again = (type: "keydown" | "keyup", event: KeyboardEvent) =>
  new KeyboardEvent(type, {
    key: event.key,
    code: event.code,
    keyCode: event.keyCode,
    which: event.which,
    location: event.location,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    modifierAltGraph: event.getModifierState("AltGraph"),
    bubbles: true,
    cancelable: true,
  });
