import { describe, expect, it } from "vitest";
import { keepBeginningOfLongText } from "../src/pdf-field-text";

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
  };
  const GraphemesCounter = {
    GetCount: (list: number[]) => list.length,
    Trim: (list: number[], count: number) => list.slice(0, count),
  };
  const win = {
    AscPDF: { CTextField: { prototype } },
    AscWord: { GraphemesCounter, CRun: { prototype: run } },
  };
  const fill = (text: string) => {
    run.Content = [...text].map((character) =>
      character === "\r" ? {} : { GetCodePoint: () => character.codePointAt(0) ?? 0 },
    );
  };
  const field = Object.create(prototype) as typeof prototype;
  return { win: win as never, field, fill, read };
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
