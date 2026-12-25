import { describe, expect, it } from "vitest";
import { completeContents } from "../src/pdf-contents";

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
