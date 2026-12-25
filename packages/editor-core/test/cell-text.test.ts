import { describe, expect, it } from "vitest";
import { type CellTextEditor, keepWholeCharacters } from "../src/cell-text";

/** Wie sdkjs cell/view/CellEditorView.js: jedes Zeichen einzeln, danach vielleicht ein Vorschlag. */
const editorWith = (suggestion = "") => {
  const added: string[] = [];
  /** Die Engine merkt sich für „Rückgängig“ die Methode selbst und vergleicht sie später. */
  const remembered = new Set<unknown>();
  const editor: CellTextEditor = {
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

  it("stays the method the engine remembers for undo", () => {
    const { editor, remembered } = editorWith();
    const before = editor._addChars;
    editor.EnterText([0x1f600]);
    editor.EnterText([0x61]);
    expect([...remembered]).toEqual([before]);
    expect(editor._addChars).toBe(before);
  });
});
