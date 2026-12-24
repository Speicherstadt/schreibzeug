import { describe, expect, it } from "vitest";
import { addAtPlace, type CommentDocument } from "../src/comment-place";

type Place = {
  /** In einem Inhaltssteuerelement in der Zeile oder um ganze Absätze. */
  control?: "inline" | "block";
  isDrawing?: boolean;
  /** Kopfzeile, Fußzeile oder Notiz. */
  isOutsideMainText?: boolean;
  /** Was die Engine außerhalb des Absatzes prüft, etwa die Auswahl mehrerer Fußnoten. */
  isRefusedOutside?: boolean;
  /** Ob jemand anderes den Absatz gesperrt hat; einen Kommentar zum ganzen Dokument hält das nicht auf. */
  isLocked?: boolean;
};

/** Eine Stelle ohne Text; die Prüfung geht wie in der Engine vom Dokument bis zum Absatz. */
const emptyPlace = ({
  control,
  isDrawing = false,
  isOutsideMainText = false,
  isRefusedOutside = false,
  isLocked = false,
}: Place) => {
  const selected = { as: isDrawing ? "object" : "nothing" };
  // Wie bei den Klassen der Engine steht die Methode am Prototyp.
  const paragraph = Object.create({ CanAddComment: () => selected.as === "text" });
  const engineCheck = {
    CanAddComment: () => !isRefusedOutside && selected.as !== "object" && paragraph.CanAddComment(),
  };
  const document: CommentDocument = Object.assign(Object.create(engineCheck), {
    GetCurrentParagraph: () => paragraph,
    GetSelectedElementsInfo: () => ({
      GetInlineLevelSdt: () => (control === "inline" ? {} : null),
      GetBlockLevelSdt: () => (control === "block" ? {} : null),
    }),
    GetDocPosType: () => {
      if (isOutsideMainText) return 2;
      return selected.as === "object" ? 3 : 0;
    },
    DrawingObjects: {
      getMajorParaDrawing: () => ({
        GetParagraph: () => null,
        SelectAsText: () => {
          selected.as = "text";
        },
      }),
    },
  });
  /** Wo der Kommentar landet (word/Editor/Document.js AddComment, word/api.js asc_addComment). */
  const add = () => {
    if (!document.CanAddComment()) return "whole document";
    return isLocked ? null : "place";
  };
  return { document, paragraph, add };
};

describe("addAtPlace", () => {
  it.each<[string, Place, string]>([
    ["an empty paragraph", {}, "place"],
    ["a selected picture", { isDrawing: true }, "place"],
    ["an empty content control in a line", { control: "inline" }, "whole document"],
    ["an empty content control around paragraphs", { control: "block" }, "whole document"],
    ["a picture in a content control", { control: "block", isDrawing: true }, "whole document"],
    ["a place the engine refuses for another reason", { isRefusedOutside: true }, "whole document"],
    ["an empty header, where other programs stumble over it", { isOutsideMainText: true }, "whole document"],
    ["a paragraph someone else has locked", { isLocked: true }, "whole document"],
    [
      "a picture in a paragraph someone else has locked",
      { isDrawing: true, isLocked: true },
      "whole document",
    ],
  ])("comments on %s", (_place, place, expected) => {
    const { document, paragraph, add } = emptyPlace(place);
    expect(addAtPlace(document, add)).toBe(expected);
    expect(Object.hasOwn(paragraph, "CanAddComment")).toBe(false);
    expect(Object.hasOwn(document, "CanAddComment")).toBe(false);
  });

  it("leaves the engine's own check as it was when adding fails", () => {
    const { document, paragraph } = emptyPlace({});
    const add = () => {
      throw new Error("kaputt");
    };
    expect(() => addAtPlace(document, add)).toThrow("kaputt");
    expect(paragraph.CanAddComment()).toBe(false);
  });
});
