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
  /** Was im Absatz steht, die Zeichnung im Element an der Stelle 1. */
  content?: string[];
};

/** Eine Stelle ohne Text; die Prüfung geht wie in der Engine vom Dokument bis zum Absatz. */
const emptyPlace = ({
  control,
  isDrawing = false,
  isOutsideMainText = false,
  isRefusedOutside = false,
  isLocked = false,
  content = ["Text", "Bild mit Text", "Text", "Ende"],
}: Place) => {
  const selected = { as: isDrawing ? "object" : "nothing" };
  // Wie bei den Klassen der Engine steht die Methode am Prototyp.
  const engineParagraph = {
    CanAddComment: () => selected.as === "text",
    AddComment: () => {
      throw new Error("Die Engine teilt den Lauf und ersetzt die Zeichnung durch eine Kopie.");
    },
  };
  const paragraph = Object.assign(Object.create(engineParagraph), {
    Content: content,
    GetParentShape: () => null,
    Get_DrawingObjectContentPos: () => ({ Get: () => 1 }),
    Internal_Content_Add: (position: number, mark: { GetId(): string }) => {
      content.splice(position, 0, mark.GetId());
    },
    Correct_Content: () => {},
  });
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
        GetId: () => "Bild",
        GetParagraph: () => paragraph,
        SelectAsText: () => {
          selected.as = "text";
        },
        SelectAsDrawing: () => {
          selected.as = "object";
        },
      }),
    },
  });
  /** Wo der Kommentar landet (word/Editor/Document.js AddComment, word/api.js asc_addComment). */
  const add = () => {
    if (!document.CanAddComment()) return "whole document";
    if (isLocked) return null;
    if (selected.as === "text")
      paragraph.AddComment({ Get_Id: () => "K", SetRangeStart: () => {}, SetRangeEnd: () => {} }, true, true);
    return "place";
  };
  return { document, paragraph, content, add };
};

class Mark {
  constructor(
    private readonly isStart: boolean,
    private readonly commentId: string,
  ) {}
  GetId() {
    return `${this.isStart ? "Anfang" : "Ende"} ${this.commentId}`;
  }
}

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
    expect(addAtPlace(document, Mark, add)).toBe(expected);
    expect(Object.hasOwn(paragraph, "CanAddComment")).toBe(false);
    expect(Object.hasOwn(paragraph, "AddComment")).toBe(false);
    expect(Object.hasOwn(document, "CanAddComment")).toBe(false);
  });

  it("puts the marks around what holds the drawing, without splitting it", () => {
    const { document, content, add } = emptyPlace({ isDrawing: true });
    addAtPlace(document, Mark, add);
    expect(content).toEqual(["Text", "Anfang K", "Bild mit Text", "Ende K", "Text", "Ende"]);
    // Als Text ausgewählt, ginge der nächste Kommentar an die Engine, und sie teilte.
    expect(document.CanAddComment()).toBe(false);
  });

  it("comments on the whole document where no mark fits after the drawing", () => {
    const content = ["Text", "Bild und Ende"];
    const { document, add } = emptyPlace({ isDrawing: true, content });
    expect(addAtPlace(document, Mark, add)).toBe("whole document");
    expect(content).toEqual(["Text", "Bild und Ende"]);
  });

  it("leaves the engine's own check as it was when adding fails", () => {
    const { document, paragraph } = emptyPlace({});
    const add = () => {
      throw new Error("kaputt");
    };
    expect(() => addAtPlace(document, Mark, add)).toThrow("kaputt");
    expect(paragraph.CanAddComment()).toBe(false);
  });
});
