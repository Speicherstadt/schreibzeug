/** cell/view/CellEditorView.js `CellEditor`, soweit es ums Tippen in eine Zelle geht. */
export type CellTextEditor = {
  /** Getippter Text als Codepoints. */
  EnterText(codes: number | number[]): boolean;
  /** Fügt ein Zeichen am Cursor ein, danach vielleicht den Rest eines Vorschlags. */
  _addChars(text: string, ...rest: unknown[]): number | undefined;
  /** Zeigt nicht in der Formelleiste, was sich ändert: Nach einer Taste dort schreibt der Browser selbst. */
  skipTLUpdate: boolean;
  isTopLineActive: boolean;
  /** Das Feld der Formelleiste. */
  input: Pick<HTMLTextAreaElement, "value" | "setSelectionRange">;
  /** Cursor und Auswahl in Codepoints; ohne Auswahl sind Anfang und Ende gleich. */
  cursorPos: number;
  selectionBegin: number;
  selectionEnd: number;
};

/** Der Cursor der Leiste zählt UTF-16. Die Engine rechnet nicht um; nach einem Emoji stünde er ein Zeichen zu weit vorn. */
const showCursorInBar = ({ input, cursorPos, selectionBegin, selectionEnd }: CellTextEditor): void => {
  const characters = [...input.value];
  const isSelected = selectionBegin !== selectionEnd;
  const [from = 0, to = 0] = (isSelected ? [selectionBegin, selectionEnd] : [cursorPos, cursorPos])
    .sort((a, b) => a - b)
    .map((position) => characters.slice(0, position).join("").length);
  input.setSelectionRange(from, to);
};

/**
 * Lässt Zeichen über U+FFFF heil, etwa Emojis und seltene chinesische Schriftzeichen (#539). `EnterText` macht
 * jedes einzeln mit `String.fromCharCode` zu Text und schneidet es dabei ab: Aus 😀 wurde ein unlesbares Zeichen,
 * aus 𠮷 ein tamilisches. Den Text der Zelle hält der Editor als ganze Codepoints; hier bekommt er sie.
 *
 * `_addChars` wird nur einmal ersetzt: Für „Rückgängig“ merkt sich der Editor die Methode selbst und überspringt
 * den Schritt, wenn sie später eine andere ist (`_performAction`).
 */
export const keepWholeCharacters = (editor: CellTextEditor): void => {
  const enterText = editor.EnterText.bind(editor);
  const addChars = editor._addChars.bind(editor);
  /**
   * Was `EnterText` gerade einfügt. Ein Vorschlag kommt erst danach. Davor holt `_syncEditors` vielleicht nach,
   * was nur in der Formelleiste steht; es nennt dabei die Stelle, getippte Zeichen nie.
   */
  const typed: number[] = [];
  editor._addChars = (text, ...rest) => {
    const code = rest.length === 0 ? typed.shift() : undefined;
    return addChars(code === undefined ? text : String.fromCodePoint(code), ...rest);
  };
  editor.EnterText = (codes) => {
    typed.push(...[codes].flat());
    // Hierher kommt aus der Leiste nur, was gewartet hat (held-input.ts). Fehlte es dort, nähme die Engine es beim
    // nächsten Zeichen wieder heraus (`_syncEditors`).
    const { skipTLUpdate } = editor;
    editor.skipTLUpdate = false;
    try {
      const isDone = enterText(codes);
      if (editor.isTopLineActive) showCursorInBar(editor);
      return isDone;
    } finally {
      editor.skipTLUpdate = skipTLUpdate;
      typed.length = 0;
    }
  };
};
