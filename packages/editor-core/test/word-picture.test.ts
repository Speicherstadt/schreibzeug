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
    IsViewMode: () => selection.isViewOnly,
    GetAllDrawingObjects: () => allDrawings,
    Endnotes: { GetAllDrawingObjects: () => inEndnotes },
    IsDrawingSelected: () => selection.isShown && selectedObjects.length > 0,
    RemoveBeforePaste: () => {
      allDrawings.splice(0, selection.replaces);
    },
    SelectDrawings: (selected) => calls.push(`${selected.length} ausgewählt`),
  };
  const allDrawings: unknown[] = ["Bild"];
  const inEndnotes: unknown[] = [];
  /** Ob die Auswahl noch gilt, ob man nur ansehen darf und wie viele Bilder das Einfügen ersetzt. */
  const selection = { isShown: true, isViewOnly: false, replaces: 0 };
  const compositeInput = { begin: () => Boolean(calls.push("Eingabemethode")) };
  const api: PastingApi = { asc_PasteData: (...args) => calls.push(["eingefügt", ...args].join(" ")) };
  typeBehindPictures(document, api);
  return { calls, document, api, allDrawings, inEndnotes, selection };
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

  it.each([
    ["a paragraph, which takes over the picture before it", 0, 0, 1, []],
    ["a picture", 0, 1, 1, ["1 ausgewählt"]],
    ["text and a picture behind another one", 0, 1, 2, []],
    ["a picture in place of another one", 1, 1, 1, ["1 ausgewählt"]],
    ["a paragraph in place of a picture", 1, 0, 1, []],
  ])("after pasting selects only pictures that are all new: %s", (_, replaces, added, toSelect, expected) => {
    const { calls, document, allDrawings, selection } = fakeDocument([]);
    allDrawings.push("noch eins");
    selection.replaces = replaces;
    document.RemoveBeforePaste();
    for (let count = 0; count < added; count += 1) allDrawings.push("neu");
    document.SelectDrawings(Array.from({ length: toSelect }));
    expect(calls).toEqual(expected);
  });

  it("selects a picture pasted into an endnote, which the engine does not count", () => {
    const { calls, document, inEndnotes } = fakeDocument([]);
    document.RemoveBeforePaste();
    inEndnotes.push("neu");
    document.SelectDrawings(["neu"]);
    expect(calls).toEqual(["1 ausgewählt"]);
  });

  it("stays on a picture where nothing may be changed", () => {
    const { calls, api, selection } = fakeDocument(["Bild"]);
    selection.isViewOnly = true;
    api.asc_PasteData("neu");
    expect(calls).toEqual(["eingefügt neu"]);
  });

  it("does not go back to a picture the cursor has left, as when dropping text elsewhere", () => {
    const { calls, api, selection } = fakeDocument(["Bild"]);
    selection.isShown = false;
    api.asc_PasteData("gezogen");
    expect(calls).toEqual(["eingefügt gezogen"]);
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
