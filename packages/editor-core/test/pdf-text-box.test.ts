import { describe, expect, it } from "vitest";
import { keepLinesOfTextBoxes, setTextOfTextBoxes } from "../src/pdf-text-box";

describe("setTextOfTextBoxes", () => {
  const CONTENTS = 7;
  /** Die Änderung der Engine: Den Text einer Notiz setzt sie selbst, den eines Textfelds oder einer beschrifteten Linie nicht. */
  const apply = (isComment: boolean, value: unknown) => {
    const annotation: { IsUseContentAsComment(): boolean; _contents?: unknown } = {
      IsUseContentAsComment: () => isComment,
      _contents: "vorher",
    };
    const calls: unknown[] = [];
    const prototype = {
      Class: annotation,
      private_SetValue: (given: unknown) => void calls.push(given),
    };
    const AscDFH = {
      historyitem_Pdf_Annot_Contents: CONTENTS,
      changesFactory: { [CONTENTS]: { prototype } },
    };
    setTextOfTextBoxes({ AscDFH } as never);
    prototype.private_SetValue(value);
    expect(calls).toEqual([value]);
    return annotation._contents;
  };

  it("sets the text of a text box or a line with a caption, also to none", () => {
    expect(apply(false, "Ort")).toBe("Ort");
    expect(apply(false, undefined)).toBeUndefined();
  });

  it("leaves the text of a note to the engine, which reports the comment as well", () => {
    expect(apply(true, "Ort")).toBe("vorher");
  });
});

describe("keepLinesOfTextBoxes", () => {
  it("separates the paragraphs with CR while the text box is left, and only then", () => {
    const paragraphs = ["eins", "", "zwei"];
    const content = {
      GetSelectedText: (_clear: boolean, options: { ParaSeparator: string }) =>
        paragraphs.map((text) => text + options.ParaSeparator).join(""),
    };
    const read = () => content.GetSelectedText(false, { ParaSeparator: "" });
    const left: string[] = [];
    const prototype = { GetDocContent: () => content, Blur: () => void left.push(read()) };
    keepLinesOfTextBoxes({ AscPDF: { CAnnotationFreeText: { prototype } } } as never);
    prototype.Blur();
    expect(left).toEqual(["eins\r\rzwei"]);
    expect(read()).toBe("einszwei");
  });

  it("reads the paragraphs as before when leaving fails", () => {
    const content = {
      GetSelectedText: (_clear: boolean, options: { ParaSeparator: string }) => options.ParaSeparator,
    };
    const fail = () => {
      throw new Error("Blur");
    };
    const prototype = { GetDocContent: () => content, Blur: fail };
    keepLinesOfTextBoxes({ AscPDF: { CAnnotationFreeText: { prototype } } } as never);
    expect(() => prototype.Blur()).toThrow("Blur");
    expect(content.GetSelectedText(false, { ParaSeparator: "|" })).toBe("|");
  });
});
