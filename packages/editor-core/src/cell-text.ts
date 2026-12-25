/** cell/view/CellEditorView.js `CellEditor`, soweit es ums Tippen in eine Zelle geht. */
export type CellTextEditor = {
  /** Getippter Text als Codepoints. */
  EnterText(codes: number | number[]): boolean;
  /** Fügt ein Zeichen am Cursor ein, danach vielleicht den Rest eines Vorschlags. */
  _addChars(text: string, ...rest: unknown[]): number | undefined;
  /** Zeigt nicht in der Formelleiste, was sich ändert: Nach einer Taste dort schreibt der Browser selbst. */
  skipTLUpdate: boolean;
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
      return enterText(codes);
    } finally {
      editor.skipTLUpdate = skipTLUpdate;
      typed.length = 0;
    }
  };
};

/** cell/view/CellEditorView.js `CellEditor`, soweit es um den Cursor der Formelleiste geht. */
export type BarCursorEditor = {
  /** Setzt den Cursor der Formelleiste dorthin, wo der des Editors steht. */
  _updateTopLineCurPos(): void;
  input: Pick<HTMLTextAreaElement, "value" | "setSelectionRange">;
  /** Stellen im Text zählt der Editor in Codepoints. */
  cursorPos: number;
  selectionBegin: number;
  selectionEnd: number;
  /** Ob die Leiste noch auf eine Schrift wartet; so lange steht dort schon mehr als im Editor. */
  loadFonts?: boolean;
};

/** Setzt den Cursor der Leiste richtig, die UTF-16 zählt: Nach einem Emoji stünde er sonst ein Zeichen zu weit vorn. */
export const keepBarCursor = (editor: BarCursorEditor): void => {
  editor._updateTopLineCurPos = () => {
    const { input, cursorPos, selectionBegin, selectionEnd, loadFonts } = editor;
    if (loadFonts) return;
    const characters = [...input.value];
    const offset = (position: number) => characters.slice(0, position).join("").length;
    const [from, to] =
      selectionBegin === selectionEnd ? [cursorPos, cursorPos] : [selectionBegin, selectionEnd];
    input.setSelectionRange(offset(Math.min(from, to)), offset(Math.max(from, to)));
  };
};
