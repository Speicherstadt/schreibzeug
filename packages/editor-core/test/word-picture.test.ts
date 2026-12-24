import { describe, expect, it } from "vitest";
import { type PictureDocument, typeBehindPictures } from "../src/word-picture";

type Drawing = PictureDocument["DrawingObjects"]["selectedObjects"][number];

/** Ein Dokument mit dieser Auswahl; `calls` hält fest, was die Engine der Reihe nach tut. */
const fakeDocument = (drawings: ("Bild" | "Form")[]) => {
  const calls: string[] = [];
  const selectedObjects = drawings.map(
    (kind): Drawing => ({
      isImage: () => kind === "Bild",
      parent: { GoToText: (before) => calls.push(before ? "davor" : "dahinter") },
    }),
  );
  const document: PictureDocument = {
    DrawingObjects: { selectedObjects },
    RemoveSelection: () => {
      calls.push("abgewählt");
      selectedObjects.length = 0;
    },
    EnterText: (value) => {
      calls.push(`Text ${value}`);
      return true;
    },
    AddToParagraph: () => calls.push("Zeichen"),
    AddNewParagraph: () => calls.push("Absatz"),
  };
  typeBehindPictures(document);
  return { calls, document };
};

describe("typing with a drawing selected", () => {
  it("goes on behind a picture, with every letter", () => {
    const { calls, document } = fakeDocument(["Bild"]);
    expect(document.EnterText("N")).toBe(true);
    document.EnterText("e");
    expect(calls).toEqual(["abgewählt", "dahinter", "Text N", "Text e"]);
  });

  it("starts a paragraph behind a picture", () => {
    const { calls, document } = fakeDocument(["Bild"]);
    document.AddNewParagraph();
    expect(calls).toEqual(["abgewählt", "dahinter", "Absatz"]);
  });

  it("puts a line break behind a picture, but formatting on it", () => {
    const { calls, document } = fakeDocument(["Bild"]);
    document.AddToParagraph({});
    document.AddToParagraph({ IsBreak: () => true });
    expect(calls).toEqual(["Zeichen", "abgewählt", "dahinter", "Zeichen"]);
  });

  it("keeps the selection when nothing was typed", () => {
    const { calls, document } = fakeDocument(["Bild"]);
    document.EnterText([]);
    expect(calls).toEqual(["Text "]);
  });

  it.each([
    ["nothing", fakeDocument([])],
    ["a shape, which takes the text itself", fakeDocument(["Form"])],
    ["several pictures", fakeDocument(["Bild", "Bild"])],
  ])("leaves the engine to it with %s selected", (_, { calls, document }) => {
    document.EnterText("N");
    expect(calls).toEqual(["Text N"]);
  });
});
