import { expect, it } from "vitest";
import { removeTextWithComment } from "../src/pdf-notes";

/** Eine Form, deren Text und Autor die Engine mit dem Kommentar ersetzt (pdf/src/annotations/base.js EditCommentData). */
const shapeOf = (author: string | undefined, text?: string) => {
  const prototype = {
    text,
    author,
    EditCommentData(data: { text: string; author: string } | undefined) {
      if (data) Object.assign(this, data);
    },
    IsUseContentAsComment: () => true,
    GetContents() {
      return this.text;
    },
    SetContents(value: string | undefined) {
      this.text = value;
    },
    GetAuthor() {
      return this.author;
    },
    SetAuthor(value: string | undefined) {
      this.author = value;
    },
    GetModDate: () => "5",
  };
  const kinds = ["Base", "FreeText", "Line", "Square", "Circle", "Ink", "Polygon", "PolyLine", "Stamp"];
  const AscPDF = Object.fromEntries(kinds.map((kind) => [`CAnnotation${kind}`, { prototype }]));
  removeTextWithComment({ AscCommon: { History: { TurnOff() {}, TurnOn() {} } }, AscPDF } as never);
  return Object.create(prototype) as typeof prototype;
};

it.each([["Jörg"], [undefined]])("gives a shape back the name %s when its comment goes", (maker) => {
  const shape = shapeOf(maker);
  for (const text of ["Erster", "Zweiter"]) {
    shape.EditCommentData({ text, author: "Anna" });
    shape.EditCommentData({ text: `${text}, geändert`, author: "Anna" });
    expect(shape.author).toBe("Anna");
    shape.EditCommentData(undefined);
    expect([shape.author, shape.text]).toEqual([maker, undefined]);
  }
});

it("does so for an answered shape, whose missing text is read as an empty one (pdf-replies.ts)", () => {
  const shape = shapeOf("Jörg", "");
  shape.EditCommentData({ text: "Erster", author: "Anna" });
  shape.EditCommentData(undefined);
  expect([shape.author, shape.text]).toEqual(["Jörg", undefined]);
});

it("leaves the name when a comment from the file goes: only it is known", () => {
  const shape = shapeOf("Jörg", "Aus der Datei");
  shape.EditCommentData(undefined);
  expect([shape.author, shape.text]).toEqual(["Jörg", undefined]);
});
