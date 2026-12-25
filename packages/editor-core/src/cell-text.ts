/** cell/view/CellEditorView.js `CellEditor`, soweit es ums Tippen in eine Zelle geht. */
export type CellTextEditor = {
  /** Getippter Text als Codepoints. */
  EnterText(codes: number | number[]): boolean;
  /** Fügt ein Zeichen am Cursor ein, danach vielleicht den Rest eines Vorschlags. */
  _addChars(text: string, ...rest: unknown[]): number | undefined;
  /** Zeigt nicht in der Formelleiste, was sich ändert: Nach einer Taste dort schreibt der Browser selbst. */
  skipTLUpdate: boolean;
};

/** cell/view/CellEditorView.js `CellEditor`, soweit es um den Cursor der Formelleiste geht. */
export type BarCursorEditor = Pick<CellTextEditor, "skipTLUpdate"> & {
  /** Beginnt eine Bearbeitung; in der Leiste dort, wo deren Cursor steht. */
  open(...args: never[]): void;
  /** Setzt den Cursor der Leiste dorthin, wo der des Editors steht. */
  _updateTopLineCurPos(): void;
  /** Übernimmt den Cursor der Leiste, etwa nach einem Klick dorthin. */
  _updateCursorByTopLine(): void;
  isTopLineActive: boolean;
  /** Ob die Leiste noch auf eine Schrift wartet; so lange steht dort schon mehr als im Editor. */
  loadFonts: boolean;
  input: Pick<HTMLTextAreaElement, "value" | "setSelectionRange">;
  /** Cursor und Auswahl in Codepoints; ohne Auswahl sind Anfang und Ende gleich. */
  cursorPos: number;
  selectionBegin: number;
  selectionEnd: number;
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

/**
 * Hält den Cursor von Editor und Leiste an derselben Stelle: Der Editor zählt Codepoints, das Feld UTF-16, und die
 * Engine rechnet in keiner Richtung um. Nach einem Emoji träfe Wartendes (held-input.ts) sonst die falsche Stelle,
 * hinter dem Ende fiele es weg. Nur eine Richtung umzurechnen verschöbe den Cursor bei jedem Hin und Her.
 */
export const keepBarCursor = (editor: BarCursorEditor): void => {
  /** Lässt die Engine den Cursor der Leiste übernehmen und rechnet ihn danach um. */
  const takeFromBar = (take: () => void) => {
    const { skipTLUpdate } = editor;
    // Sonst schriebe die Engine die Stelle in die Leiste zurück, bevor sie umgerechnet ist.
    editor.skipTLUpdate = true;
    try {
      take();
    } finally {
      editor.skipTLUpdate = skipTLUpdate;
    }
    if (!editor.isTopLineActive) return;
    const toCodepoints = (position: number) =>
      position < 0 ? position : [...editor.input.value.slice(0, position)].length;
    editor.cursorPos = toCodepoints(editor.cursorPos);
    editor.selectionBegin = toCodepoints(editor.selectionBegin);
    editor.selectionEnd = toCodepoints(editor.selectionEnd);
  };
  const open = editor.open.bind(editor);
  const updateCursor = editor._updateCursorByTopLine.bind(editor);
  editor.open = (...args) => takeFromBar(() => open(...args));
  editor._updateCursorByTopLine = () => takeFromBar(updateCursor);
  editor._updateTopLineCurPos = () => {
    const { input, cursorPos, selectionBegin, selectionEnd, loadFonts } = editor;
    if (loadFonts) return;
    const characters = [...input.value];
    const toUtf16 = (position: number) => characters.slice(0, position).join("").length;
    const [from, to] =
      selectionBegin === selectionEnd ? [cursorPos, cursorPos] : [selectionBegin, selectionEnd];
    input.setSelectionRange(toUtf16(Math.min(from, to)), toUtf16(Math.max(from, to)));
  };
};
