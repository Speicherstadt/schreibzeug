import { describe, expect, it } from "vitest";
import { alwaysFitFirstLine, keepBeginningOfLongText, keepWideCharacters } from "../src/pdf-field-text";

const codes = (text: string) => Array.from(text, (character) => character.codePointAt(0) ?? 0);
const TEXT_FIELD = 30;

/** So weit wie die Engine: `fromCharCode` aus ganzen Codepunkten (word/Editor/Run.js, pdf/src/forms/text.js). */
const engine = (limit = 0) => {
  const run = {
    Content: [] as { GetCodePoint?(): number }[],
    Get_Text(into: { Text: string | null }) {
      for (const item of this.Content)
        if (item.GetCodePoint) into.Text += String.fromCharCode(item.GetCodePoint());
        else into.Text += "\r";
    },
  };
  const read = () => {
    const into = { Text: "" as string | null };
    run.Get_Text(into);
    return into.Text ?? "";
  };
  const prototype = {
    shown: "",
    changes: [] as unknown[],
    content: { getAllText: read, GetCalculatedTextPr: () => ({}) },
    GetCharLimit: () => limit,
    GetType: () => TEXT_FIELD,
    clipEnterChars: (entered: number[]) => entered,
    UpdateDisplayValue(text: string) {
      this.shown = this.GetType() === TEXT_FIELD ? String.fromCharCode(...codes(text)) : text;
    },
    DoKeystrokeAction(entered?: number[] | null) {
      this.changes.push(entered?.map((code) => String.fromCharCode(code)).join(""));
      return {};
    },
    CalcDocPos: (start: number, end: number): object => ({ start, end }),
  };
  /** Das Kombifeld bekommt beim Laden eigene Kopien (pdf/src/forms/combobox.js). */
  const combo = { ...prototype, changes: [] as unknown[] };
  const GraphemesCounter = {
    GetCount: (list: number[]) => list.length,
    Trim: (list: number[], count: number) => list.slice(0, count),
  };
  const win = {
    AscPDF: { CTextField: { prototype }, CComboBoxField: { prototype: combo } },
    AscWord: { GraphemesCounter, CRun: { prototype: run } },
  };
  const fill = (text: string) => {
    run.Content = [...text].map((character) =>
      character === "\r" ? {} : { GetCodePoint: () => character.codePointAt(0) ?? 0 },
    );
  };
  const field = Object.create(prototype) as typeof prototype;
  return { win: win as never, field, combo, fill, read };
};

describe("keepBeginningOfLongText", () => {
  it("keeps the beginning of what was entered, wherever it went in", () => {
    const { win, field, fill } = engine(10);
    keepBeginningOfLongText(win);
    const enter = (inField: string, entered: string) => {
      fill(inField);
      return String.fromCodePoint(...field.clipEnterChars(codes(entered)));
    };
    expect(enter("0123456789ABC", "0123456789ABC")).toBe("0123456789");
    expect(enter("0123456789ABCvor", "0123456789ABC")).toBe("0123456");
    expect(enter("0123456789", "0123456789")).toBe("0123456789");
    expect(enter("0123456789x", "x")).toBe("");
    expect(enter("01234\r56789", "01234\r56789")).toBe("01234\r5678");
  });

  it("leaves a field without a limit alone", () => {
    const { win, field, fill } = engine();
    keepBeginningOfLongText(win);
    fill("0123456789ABC");
    expect(field.clipEnterChars([65])).toEqual([65]);
  });
});

describe("keepWideCharacters", () => {
  const TEXT = "Hi 😀\r𠮷x";
  it("keeps characters beyond U+FFFF when text is read, taken over and checked by a script", () => {
    const { win, field, fill, read } = engine();
    keepWideCharacters(win);
    fill(TEXT);
    expect(read()).toBe(TEXT);
    field.UpdateDisplayValue(TEXT);
    expect(field.shown).toBe(TEXT);
    expect(field.GetType()).toBe(TEXT_FIELD);
    field.DoKeystrokeAction(codes("😀x"));
    field.DoKeystrokeAction();
    field.DoKeystrokeAction(null);
    expect(field.changes).toEqual(["😀x", undefined, undefined]);
  });

  it("places the selection behind an emoji by characters, in text and combo fields", () => {
    const { win, field, combo, fill } = engine();
    keepWideCharacters(win);
    for (const box of [field, combo]) {
      fill("a😀b");
      // Hinter dem b; die Engine zählt das Emoji als zwei.
      expect(box.CalcDocPos(4, 4)).toEqual({ start: 3, end: 3 });
      // Die Rücktaste hinter dem Emoji und Entf davor nehmen eine Hälfte.
      expect(box.CalcDocPos(2, 3)).toEqual({ start: 1, end: 2 });
      expect(box.CalcDocPos(1, 2)).toEqual({ start: 1, end: 2 });
      fill("abc");
      expect(box.CalcDocPos(1, 4)).toEqual({ start: 1, end: 4 });
    }
    combo.DoKeystrokeAction(codes("😀"));
    expect(combo.changes).toEqual(["😀"]);
  });

  it("leaves other text to the engine", () => {
    const { win, field, fill, read } = engine();
    keepWideCharacters(win);
    fill("Grüße\r");
    expect(read()).toBe("Grüße\r");
    field.UpdateDisplayValue("Grüße");
    expect(field.shown).toBe("Grüße");
  });
});

describe("alwaysFitFirstLine", () => {
  /** Misst wie die Engine nur die Höhe (pdf/src/forms/text.js `IsTextOutOfForm`): Das Feld ist 14 pt hoch. */
  const measured = (lines: number, lineHeight: number, hor = false) => {
    const prototype = { IsTextOutOfForm: (_: object) => ({ hor, ver: lines * lineHeight > 14 }) };
    alwaysFitFirstLine({ AscPDF: { CTextField: { prototype } } } as never);
    return prototype.IsTextOutOfForm({ GetElement: () => ({ GetLinesCount: () => lines }) });
  };

  it("has room for one line, even if its font is higher than the field", () => {
    expect(measured(1, 15)).toEqual({ hor: false, ver: false });
  });

  it("has no room for a second line that does not fit, and leaves the width to the engine", () => {
    expect(measured(2, 15).ver).toBe(true);
    expect(measured(2, 7).ver).toBe(false);
    expect(measured(1, 15, true).hor).toBe(true);
  });
});
