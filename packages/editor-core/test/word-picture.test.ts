import { describe, expect, it } from "vitest";
import { type PastingApi, type PictureDocument, typeBehindPictures } from "../src/word-picture";

type Drawing = PictureDocument["DrawingObjects"]["selectedObjects"][number];

/** Ein Dokument mit dieser Auswahl; `calls` hält fest, was die Engine der Reihe nach tut. */
const fakeDocument = (drawings: ("Bild" | "Form")[], isLocked = false) => {
  const calls: string[] = [];
  const selectedObjects = drawings.map(
    (kind): Drawing => ({
      isImage: () => kind === "Bild",
      parent: {
        GoToText: (before) => calls.push(before ? "davor" : "dahinter"),
        GetParagraph: () => ({ Lock: { Is_Locked: () => isLocked } }),
      },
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
    AddToParagraph: (_, ...rest) => calls.push(["Zeichen", ...rest].join(" ")),
    AddNewParagraph: (...args) => calls.push(["Absatz", ...args].join(" ")),
    getCompositeInput: () => compositeInput,
    GetAllDrawingObjects: () => allDrawings,
    SelectDrawings: () => calls.push("ausgewählt"),
  };
  const allDrawings: unknown[] = ["Bild"];
  const compositeInput = { begin: () => Boolean(calls.push("Eingabemethode")) };
  const api: PastingApi = { asc_PasteData: (...args) => calls.push(["eingefügt", ...args].join(" ")) };
  typeBehindPictures(document, api);
  return { calls, document, api, allDrawings };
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

  it.each(["IsText", "IsSpace"])("puts a character from a shortcut behind a picture (%s)", (question) => {
    const { calls, document } = fakeDocument(["Bild"]);
    document.AddToParagraph({ [question]: () => true }, false);
    expect(calls).toEqual(["abgewählt", "dahinter", "Zeichen false"]);
  });

  it("hands on how the engine starts a paragraph itself", () => {
    const { calls, document } = fakeDocument(["Bild"]);
    document.AddNewParagraph(false, true);
    expect(calls).toEqual(["abgewählt", "dahinter", "Absatz false true"]);
  });

  it("puts what an input method or the clipboard writes behind a picture", () => {
    const composing = fakeDocument(["Bild"]);
    expect(composing.document.getCompositeInput().begin()).toBe(true);
    expect(composing.calls).toEqual(["abgewählt", "dahinter", "Eingabemethode"]);
    const pasting = fakeDocument(["Bild"]);
    pasting.api.asc_PasteData("Text", "neu");
    expect(pasting.calls).toEqual(["abgewählt", "dahinter", "eingefügt Text neu"]);
  });

  it("selects what was pasted only if a picture came with it", () => {
    const { calls, document, api, allDrawings } = fakeDocument([]);
    api.asc_PasteData("Absatz");
    document.SelectDrawings();
    expect(calls).toEqual(["eingefügt Absatz"]);
    api.asc_PasteData("Bild");
    allDrawings.push("eingefügt");
    document.SelectDrawings();
    expect(calls).toEqual(["eingefügt Absatz", "eingefügt Bild", "ausgewählt"]);
    // Ohne Einfügen davor, etwa von einem Plugin.
    document.SelectDrawings();
    expect(calls).toHaveLength(4);
  });

  it("keeps the picture selected for both in a paragraph someone else has locked", () => {
    const { calls, document, api } = fakeDocument(["Bild"], true);
    document.getCompositeInput().begin();
    api.asc_PasteData("Text", "neu");
    expect(calls).toEqual(["Eingabemethode", "eingefügt Text neu"]);
  });

  it("leaves a line break to the engine in a paragraph someone else has locked", () => {
    const { calls, document } = fakeDocument(["Bild"], true);
    document.AddToParagraph({ IsBreak: () => true });
    expect(calls).toEqual(["Zeichen"]);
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
