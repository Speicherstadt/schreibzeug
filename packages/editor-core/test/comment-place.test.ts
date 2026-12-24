import { describe, expect, it } from "vitest";
import { addAtPlace, type CommentDocument } from "../src/comment-place";

type Place = {
  /** Ob das Element am Cursor einen Kommentar erlaubt, etwa ein Inhaltssteuerelement. */
  isOpen?: boolean;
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
  isOpen = true,
  isDrawing = false,
  isOutsideMainText = false,
  isRefusedOutside = false,
  isLocked = false,
}: Place) => {
  const selected = { as: isDrawing ? "object" : "nothing" };
  // Wie bei den Klassen der Engine steht die Methode am Prototyp.
  const paragraph = Object.assign(Object.create({ CanAddComment: () => selected.as === "text" }), {
    Content: [{ CanAddComment: () => isOpen }],
    CurPos: { ContentPos: 0 },
  });
  const document: CommentDocument = {
    CanAddComment: () => !isRefusedOutside && selected.as !== "object" && paragraph.CanAddComment(),
    GetCurrentParagraph: () => paragraph,
    GetDocPosType: () => {
      if (isOutsideMainText) return 2;
      return selected.as === "object" ? 3 : 0;
    },
    DrawingObjects: {
      getMajorParaDrawing: () => ({
        SelectAsText: () => {
          selected.as = "text";
        },
      }),
    },
  };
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
    ["a locked content control", { isOpen: false }, "whole document"],
    ["a place the engine refuses for another reason", { isRefusedOutside: true }, "whole document"],
    ["an empty header, where other programs stumble over it", { isOutsideMainText: true }, "whole document"],
    ["a paragraph someone else has locked", { isLocked: true }, "whole document"],
  ])("comments on %s", (_place, place, expected) => {
    const { document, paragraph, add } = emptyPlace(place);
    expect(addAtPlace(document, add)).toBe(expected);
    expect(Object.hasOwn(paragraph, "CanAddComment")).toBe(false);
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
