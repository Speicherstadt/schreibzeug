import { describe, expect, it } from "vitest";
import {
  type BarCursorEditor,
  type CellTextEditor,
  keepBarCursor,
  keepWholeCharacters,
} from "../src/cell-text";

/** Wie sdkjs cell/view/CellEditorView.js: jedes Zeichen einzeln, danach vielleicht ein Vorschlag. */
const editorWith = (suggestion = "") => {
  const added: string[] = [];
  /** Die Engine merkt sich für „Rückgängig“ die Methode selbst und vergleicht sie später. */
  const remembered = new Set<unknown>();
  const editor: CellTextEditor = {
    skipTLUpdate: true,
    EnterText(codes) {
      remembered.add(this._addChars);
      for (const code of [codes].flat()) this._addChars(String.fromCharCode(code));
      if (suggestion) this._addChars(suggestion);
      return false;
    },
    _addChars: (text) => added.push(text),
  };
  keepWholeCharacters(editor);
  return { editor, added, remembered };
};

describe("typing into a cell", () => {
  it("keeps characters beyond U+FFFF whole", () => {
    const { editor, added } = editorWith();
    editor.EnterText([0x61, 0x1f600, 0x20bb7]);
    editor.EnterText(0x1d11e);
    expect(added).toEqual(["a", "😀", "𠮷", "𝄞"]);
  });

  it("leaves what the engine suggests after it as it is", () => {
    const { editor, added } = editorWith("hr");
    editor.EnterText([0x55]);
    editor._addChars("später");
    expect(added).toEqual(["U", "hr", "später"]);
  });

  it("leaves what the engine first takes over from the formula bar as it is", () => {
    const added: unknown[][] = [];
    const editor: CellTextEditor = {
      skipTLUpdate: true,
      // `_syncEditors` holt in `EnterText` erst nach, was nur in der Formelleiste steht, und nennt die Stelle.
      EnterText(code) {
        this._addChars("日", 2);
        this._addChars(String.fromCharCode(code as number));
        return true;
      },
      _addChars: (...args) => added.push(args),
    };
    keepWholeCharacters(editor);
    editor.EnterText(0x1f600);
    expect(added).toEqual([["日", 2], ["😀"]]);
  });

  it("forgets what the engine did not take, because no cell is open or it failed", () => {
    const added: string[] = [];
    const editorThat = (enterText: () => boolean) => {
      const editor: CellTextEditor = {
        skipTLUpdate: true,
        EnterText: enterText,
        _addChars: (text) => added.push(text),
      };
      keepWholeCharacters(editor);
      return editor;
    };
    const closed = editorThat(() => true);
    closed.EnterText([0x1f600]);
    closed._addChars("eins");
    const failing = editorThat(() => {
      throw new Error("engine");
    });
    expect(() => failing.EnterText([0x1f600])).toThrow("engine");
    failing._addChars("zwei");
    expect(added).toEqual(["eins", "zwei"]);
  });

  it("tells how much it added, which input methods count on", () => {
    // `Replace_CompositeText` merkt sich damit, wie viel es beim nächsten Mal ersetzt.
    const editor: CellTextEditor = {
      skipTLUpdate: true,
      EnterText: () => false,
      _addChars: (text) => text.length,
    };
    keepWholeCharacters(editor);
    expect(editor._addChars("日本")).toBe(2);
  });

  it("stays the method the engine remembers for undo", () => {
    const { editor, remembered } = editorWith();
    const before = editor._addChars;
    editor.EnterText([0x1f600]);
    editor.EnterText([0x61]);
    expect([...remembered]).toEqual([before]);
    expect(editor._addChars).toBe(before);
  });
});

describe("the cursor of the formula bar", () => {
  /** Wie sdkjs cell/view/CellEditorView.js: reicht Stellen in beide Richtungen weiter, ohne umzurechnen. */
  const editorWithBar = (value: string) => {
    const input = document.createElement("textarea");
    input.value = value;
    const editor: BarCursorEditor = {
      skipTLUpdate: false,
      loadFonts: false,
      isTopLineActive: true,
      input,
      cursorPos: 0,
      selectionBegin: -1,
      selectionEnd: -1,
      open() {
        this.cursorPos = input.selectionStart;
      },
      _updateTopLineCurPos() {},
      _updateCursorByTopLine() {
        const { selectionStart, selectionEnd } = input;
        const isSelected = selectionStart !== selectionEnd;
        this.cursorPos = selectionEnd;
        this.selectionBegin = isSelected ? selectionStart : -1;
        this.selectionEnd = isSelected ? selectionEnd : -1;
        if (!this.skipTLUpdate) this._updateTopLineCurPos();
      },
    };
    keepBarCursor(editor);
    return { editor, input };
  };

  it("is taken over in codepoints and shown in UTF-16", () => {
    const { editor, input } = editorWithBar("a😀b👍🏽c");
    // Hinter „b“ sind es vier Einheiten in UTF-16 und drei Codepoints.
    input.setSelectionRange(4, 4);
    editor._updateCursorByTopLine();
    expect([editor.cursorPos, editor.selectionBegin, editor.selectionEnd]).toEqual([3, -1, -1]);
    expect(input.selectionStart).toBe(4);
    editor.cursorPos = 5;
    editor._updateTopLineCurPos();
    expect([input.selectionStart, input.selectionEnd]).toEqual([8, 8]);
  });

  it("is taken over in codepoints when a cell opens in the bar, not when it opens in the sheet", () => {
    const { editor, input } = editorWithBar("😀alt");
    input.setSelectionRange(5, 5);
    editor.open();
    expect(editor.cursorPos).toBe(4);
    editor.isTopLineActive = false;
    editor.open();
    expect(editor.cursorPos).toBe(5);
  });

  it("keeps a selection, also one made backwards", () => {
    const { editor, input } = editorWithBar("😀abc");
    input.setSelectionRange(3, 5);
    editor._updateCursorByTopLine();
    expect([editor.selectionBegin, editor.selectionEnd]).toEqual([2, 4]);
    Object.assign(editor, { selectionBegin: 3, selectionEnd: 1 });
    editor._updateTopLineCurPos();
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4]);
  });

  it("stays where the person types while the bar waits for a font", () => {
    const { editor, input } = editorWithBar("😀abc");
    input.setSelectionRange(5, 5);
    Object.assign(editor, { loadFonts: true, cursorPos: 1 });
    editor._updateTopLineCurPos();
    expect(input.selectionStart).toBe(5);
  });
});
