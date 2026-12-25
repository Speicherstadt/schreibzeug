/** cell/view/CellEditorView.js `CellEditor`, soweit es ums Tippen in eine Zelle geht. */
export type CellTextEditor = {
  /** Getippter Text als Codepoints. */
  EnterText(codes: number | number[]): boolean;
  /** Fügt ein Zeichen am Cursor ein, danach vielleicht den Rest eines Vorschlags. */
  _addChars(text: string, ...rest: unknown[]): number | undefined;
};

/**
 * Lässt Zeichen über U+FFFF heil, etwa Emojis und seltene chinesische Schriftzeichen (#539). `EnterText` macht
 * jedes einzeln mit `String.fromCharCode` zu Text und schneidet es dabei ab: Aus 😀 wurde ein unlesbares Zeichen,
 * aus 𠮷 ein tamilisches. Alles andere rechnet der Editor mit ganzen Codepoints; hier bekommt er sie.
 */
export const keepWholeCharacters = (editor: CellTextEditor): void => {
  const enterText = editor.EnterText.bind(editor);
  const addChars = editor._addChars.bind(editor);
  editor.EnterText = (codes) => {
    const typed = [codes].flat();
    editor._addChars = (text, ...rest) => {
      const code = typed.shift();
      return addChars(code === undefined ? text : String.fromCodePoint(code), ...rest);
    };
    try {
      return enterText(codes);
    } finally {
      editor._addChars = addChars;
    }
  };
};
