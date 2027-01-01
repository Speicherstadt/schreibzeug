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
  /** Was im Absatz steht; der Cursor oder die Zeichnung ist im Element an der Stelle 1. */
  content?: string[];
  /** Wie viele Zeichen in diesem Element rechts vom Cursor stehen. */
  rest?: number;
};

/** Eine Stelle ohne Text; die Prüfung geht wie in der Engine vom Dokument bis zum Absatz. */
const emptyPlace = ({
  control,
  isDrawing = false,
  isOutsideMainText = false,
  isRefusedOutside = false,
  isLocked = false,
  content = ["Text", "Bild mit Text", "Text", "Ende"],
  rest = 0,
}: Place) => {
  const selected = { as: isDrawing ? "object" : "nothing" };
  // Wie bei den Klassen der Engine steht die Methode am Prototyp.
  const engineParagraph = {
    CanAddComment: () => selected.as === "text",
    AddComment: () => {
      if (isDrawing || rest > 0)
        throw new Error("Die Engine teilt den Lauf und kopiert, was dahinter steht.");
      content.splice(2, 0, "Marken der Engine");
    },
  };
  const paragraph = Object.assign(Object.create(engineParagraph), {
    get Content() {
      return content.map((text) => ({ Content: [...text] }));
    },
    Get_ParaContentPos: () => ({
      Get: (depth: number) => (depth === 0 ? 1 : (content[1]?.length ?? 0) - rest),
    }),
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
    GetLocalTrackRevisions: () => null,
    SetLocalTrackRevisions: () => {},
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
      }),
    },
    GetSelectionState: () => [selected.as],
    SetSelectionState: ([as]: string[]) => {
      selected.as = as ?? "nothing";
    },
    UpdateInterface: () => {},
    UpdateSelection: () => {},
  });
  /** Wo der Kommentar landet (word/Editor/Document.js AddComment, word/api.js asc_addComment). */
  const add = () => {
    if (!document.CanAddComment()) return "whole document";
    if (isLocked) return null;
    if (selected.as !== "object")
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

  it("lets undoing go back to the selection from before", () => {
    const { document } = emptyPlace({ isDrawing: true });
    const remembered: unknown[] = [];
    addAtPlace(document, Mark, () => {
      // word/Editor/History.js Create_NewPoint merkt sie sich, wenn die Aktion anfängt.
      remembered.push(...document.GetSelectionState());
      return "place";
    });
    expect(remembered).toEqual(["object"]);
  });

  it("tells the comment which marks are its own, so that deleting it takes them away", () => {
    const { document, paragraph } = emptyPlace({ isDrawing: true });
    const range: Record<string, string> = {};
    // word/Editor/Comments.js RemoveMarks sucht die Marken über RangeStart und RangeEnd.
    const comment = {
      Get_Id: () => "K",
      SetRangeStart: (id: string) => Object.assign(range, { start: id }),
      SetRangeEnd: (id: string) => Object.assign(range, { end: id }),
    };
    addAtPlace(document, Mark, () => {
      paragraph.AddComment(comment);
      return "place";
    });
    expect(range).toEqual({ start: "Anfang K", end: "Ende K" });
  });

  it("does the same around text when the cursor is before some of it", () => {
    const { document, content, add } = emptyPlace({ rest: 3 });
    addAtPlace(document, Mark, add);
    expect(content).toEqual(["Text", "Anfang K", "Bild mit Text", "Ende K", "Text", "Ende"]);
  });

  it("leaves it to the engine where nothing follows the cursor", () => {
    const { document, content, add } = emptyPlace({});
    addAtPlace(document, Mark, add);
    expect(content).toEqual(["Text", "Bild mit Text", "Marken der Engine", "Text", "Ende"]);
  });

  it("comments on the whole document where no mark fits after the drawing", () => {
    const content = ["Text", "Bild und Ende"];
    const { document, add } = emptyPlace({ isDrawing: true, content });
    expect(addAtPlace(document, Mark, add)).toBe("whole document");
    expect(content).toEqual(["Text", "Bild und Ende"]);
  });

  it.each([true, false, null])(
    "tracks changes as before afterwards, also when adding fails (%s)",
    (before) => {
      const { document, add } = emptyPlace({});
      const tracking: { own: boolean | null } = { own: before };
      document.GetLocalTrackRevisions = () => tracking.own;
      document.SetLocalTrackRevisions = (own) => {
        tracking.own = own;
      };
      const during: (boolean | null)[] = [];
      addAtPlace(document, Mark, () => {
        during.push(tracking.own);
        return add();
      });
      expect(during).toEqual([false]);
      expect(tracking.own).toBe(before);
      const fail = () => {
        throw new Error("kaputt");
      };
      expect(() => addAtPlace(document, Mark, fail)).toThrow("kaputt");
      expect(tracking.own).toBe(before);
    },
  );

  it("leaves the engine's own check as it was when adding fails", () => {
    const { document, paragraph } = emptyPlace({});
    const add = () => {
      throw new Error("kaputt");
    };
    expect(() => addAtPlace(document, Mark, add)).toThrow("kaputt");
    expect(paragraph.CanAddComment()).toBe(false);
  });
});
