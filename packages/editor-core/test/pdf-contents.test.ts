import { describe, expect, it } from "vitest";
import { completeContents, keepLines } from "../src/pdf-contents";

type Annotation = {
  _contents: string | undefined;
  IsFreeText(): boolean;
  IsLine(): boolean;
  IsUseContentAsComment(): boolean;
};

const annotation = (kind: "note" | "textBox" | "line" | "captionedLine", contents?: string): Annotation => ({
  _contents: contents,
  IsFreeText: () => kind === "textBox",
  IsLine: () => kind === "line" || kind === "captionedLine",
  IsUseContentAsComment: () => kind === "note" || kind === "line",
});

/** Setzt den Text wie die Engine beim Wiederholen (pdf/src/history/annotsChanges.js) und nennt, was sie meldet. */
const receive = (target: Annotation, value: string | undefined) => {
  const reported: unknown[] = [];
  const CONTENTS = 7;
  const change = {
    Class: target,
    private_SetValue(this: { Class: Annotation; _contents?: string }, text: string | undefined) {
      if (this.Class.IsUseContentAsComment()) this.Class._contents = text;
      else this._contents = text as string;
    },
  };
  const win = {
    AscDFH: {
      historyitem_Pdf_Annot_Contents: CONTENTS,
      changesFactory: { [CONTENTS]: { prototype: change } },
    },
  };
  const pdf = { CheckComment: (reportedAnnotation: unknown) => reported.push(reportedAnnotation) };
  completeContents(win as never, { getPDFDoc: () => pdf } as never);
  change.private_SetValue(value);
  return reported;
};

describe("completeContents", () => {
  it("reports a comment whose text was empty", () => {
    const note = annotation("note", "");
    expect(receive(note, "Bitte prüfen")).toEqual([note]);
    expect(note._contents).toBe("Bitte prüfen");
  });

  it("leaves to the engine what it reports itself or what stays empty", () => {
    expect(receive(annotation("note"), "Bitte prüfen")).toEqual([]);
    expect(receive(annotation("line", "alt"), "neu")).toEqual([]);
    expect(receive(annotation("note", ""), undefined)).toEqual([]);
  });

  it.each(["textBox", "captionedLine"] as const)("gives a %s its text, which is no comment", (kind) => {
    const target = annotation(kind, "");
    expect(receive(target, "Ort")).toEqual([]);
    expect(target._contents).toBe("Ort");
    receive(target, undefined);
    expect(target._contents).toBeUndefined();
  });
});

describe("keepLines", () => {
  /** Verlässt ein Textfeld, in dem diese Zeilen stehen, wie die Engine (pdf/src/annotations/freeText.js Blur). */
  const leave = (contents: string | undefined, lines: string[]) => {
    const content = {
      GetSelectedText: (_clear: boolean, { ParaSeparator }: { ParaSeparator: string }) =>
        lines.map((line) => line + ParaSeparator).join(""),
    };
    const left = { text: "" };
    const prototype = {
      GetDocContent: () => content,
      GetContents: () => contents,
      Blur: () => {
        left.text = content.GetSelectedText(false, { ParaSeparator: "" });
      },
    };
    keepLines({ AscPDF: { CAnnotationFreeText: { prototype } } } as never);
    prototype.Blur();
    return { ...left, after: content.GetSelectedText(false, { ParaSeparator: "" }) };
  };

  it("puts a line break between the lines, and none after the last", () => {
    expect(leave("", ["Ort", "Tag"]).text).toBe("Ort\rTag");
    expect(leave("", ["Ort", ""]).text).toBe("Ort\r");
    expect(leave(undefined, [""]).text).toBe("");
  });

  // Sonst wäre schon das Verlassen eine Änderung.
  it("leaves a text as another program broke its lines, as long as it is the same", () => {
    expect(leave("Ort\nTag", ["Ort", "Tag"]).text).toBe("Ort\nTag");
    expect(leave("Ort\r\nTag", ["Ort", "Tag"]).text).toBe("Ort\r\nTag");
    expect(leave("Ort\nTag", ["Ort", "Tage"]).text).toBe("Ort\rTage");
  });

  // Ohne formatierten Text macht die Engine aus CR einen Absatz und aus LF einen Umbruch darin
  // (pdf/src/annotations/freeText.js private_UpdateRichContent).
  it("leaves a text with CRLF that the engine reads as two breaks", () => {
    expect(leave("Ort\r\nTag", ["Ort", "\rTag"]).text).toBe("Ort\r\nTag");
  });

  it("reads the text outside of leaving as before", () => {
    expect(leave("", ["Ort", "Tag"]).after).toBe("OrtTag");
  });
});
