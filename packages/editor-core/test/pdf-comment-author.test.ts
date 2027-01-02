import { expect, it } from "vitest";
import { mergePdfCommentChanges } from "../src/pdf-comment-changes";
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

// So kommt der Kommentar bei den anderen an, und so legt „Wiederholen“ ihn wieder an (pdf/src/history/annotsChanges.js).
it("does so for an answered shape whose comment came as a change", () => {
  const dataOf = (text = "", userId = "", author = "") => ({
    m_sUserData: "form",
    m_sText: text,
    m_sUserId: userId,
    m_sUserName: author,
  });
  type Data = ReturnType<typeof dataOf>;
  const plain = shapeOf("Jörg", "");
  const shape = Object.assign(plain, {
    Id: "form",
    userId: "jörg",
    GetReplies: () => [],
    IsComment: () => false,
    SetModDate: () => {},
    SetUserId(id: string) {
      this.userId = id;
    },
    GetAscCommentData(): Data {
      return dataOf(plain.text, this.userId, plain.author);
    },
  });
  class Change {
    readonly Type = 1;
    readonly Class = shape;
    constructor(
      readonly Old: Data,
      readonly New: Data,
    ) {}
    Undo() {}
    Redo() {
      shape.EditCommentData({ text: this.New.m_sText, author: this.New.m_sUserName });
    }
    Merge = () => false;
  }
  class CCommentData {
    Read_FromAscCommentData(data: object) {
      Object.assign(this, data);
    }
  }
  mergePdfCommentChanges({
    AscCommon: { CCommentData, History: { TurnOff() {}, TurnOn() {} } },
    AscDFH: { historyitem_Pdf_Annot_Comment_Data: 1, changesFactory: { 1: Change } },
  } as never);

  new Change(shape.GetAscCommentData(), dataOf("Erster", "anna", "Anna")).Redo();
  expect([shape.author, shape.text]).toEqual(["Anna", "Erster"]);
  shape.EditCommentData(undefined);
  expect([shape.author, shape.text]).toEqual(["Jörg", undefined]);
});
