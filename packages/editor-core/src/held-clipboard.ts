/** Welche Tasten kopieren, ausschneiden und einfügen, für Eingaben, die warten (held-input.ts). */

export const isCommand = ({ ctrlKey, metaKey, altKey }: KeyboardEvent) => (ctrlKey || metaKey) && !altKey;

/** Der Buchstabe wie bei der Engine und dem Browser, auch wenn die Tastatur kyrillisch schreibt; ab 91 sind Tastencodes keine Zeichen. */
export const letterOf = ({ keyCode, key }: KeyboardEvent) =>
  (keyCode && keyCode <= 90 ? String.fromCharCode(keyCode) : key).toLowerCase();

/** Strg+C, Cmd+C oder Strg+Einfg. */
export const isCopy = (event: KeyboardEvent) =>
  isCommand(event) && !event.shiftKey && (event.key === "Insert" || letterOf(event) === "c");

/** Strg+X, Strg+V (auch mit Umschalt), Umschalt+Entf oder Umschalt+Einfg. */
export const isCutOrPaste = (event: KeyboardEvent) => {
  const { key, shiftKey, ctrlKey, metaKey, altKey } = event;
  if (shiftKey && !ctrlKey && !metaKey && !altKey) return key === "Delete" || key === "Insert";
  return isCommand(event) && (letterOf(event) === "v" || (letterOf(event) === "x" && !shiftKey));
};
