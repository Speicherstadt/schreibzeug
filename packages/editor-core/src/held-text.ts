/** Der Text im Eingabefeld der Engine, während er wartet (held-input.ts). */

/** Text, den der Browser ins Eingabefeld geschrieben hat, und wie viele Zeichen er dafür löschte. */
export type Written = { removed: number; text: string };

/** Was sich von `before` zu `after` geändert hat; alles ab der ersten anderen Stelle gilt als neu. */
export const changeOf = (before: string, after: string): Written => {
  const [old, now] = [[...before], [...after]];
  const different = old.findIndex((char, index) => char !== now[index]);
  const kept = different === -1 ? old.length : different;
  return { removed: old.length - kept, text: now.slice(kept).join("") };
};

export const fill = (field: HTMLElement, value: string): void => {
  if ("value" in field) field.value = value;
  else field.textContent = value;
};

/**
 * Nimmt aus dem Eingabefeld, was der Browser gerade hineingeschrieben hat; danach steht dort wieder,
 * was die Engine kennt. Auf dem iPhone ist es ein bearbeitbares Element und kein Textfeld
 * (common/text_input2.js InputTextElementType); dort schreibt der Browser Leerzeichen als geschützte.
 */
export const takeText = (input: { getAreaValue(): string }, field: HTMLElement, known: string): Written => {
  const change = changeOf(known, input.getAreaValue());
  if (!change.removed && !change.text) return change;
  fill(field, known);
  return "value" in field ? change : { ...change, text: change.text.replaceAll("\u00a0", " ") };
};
