import { describe, expect, it } from "vitest";
import { keepCommentSplits } from "../src/comment-undo";

const START = 40;
const END = 41;
const OTHER = 1;
class ParaComment {}

type Fake = {
  name: string;
  Type: number;
  run?: string;
  NextRun?: string;
  Items?: unknown[];
  reverted?: boolean;
};

const change = ({ name, Type, run = "Absatz", NextRun, Items, reverted = false }: Fake) => ({
  name,
  Type,
  ...(NextRun !== undefined && { NextRun }),
  Items: Items ?? [],
  GetClass: () => run,
  IsContentChange: () => Items !== undefined,
  IsAdd: () => true,
  IsReverted: () => reverted,
});

/** Was ein Kommentar auf dem Ende eines Laufs an Änderungen hinterlässt (word/Editor/Paragraph.js AddComment). */
const comment = () => [
  change({ name: "Kommentar", Type: OTHER, Items: [{}] }),
  change({ name: "teilt", Type: START, run: "alt", NextRun: "neu" }),
  change({ name: "nimmt heraus", Type: OTHER, run: "alt", Items: ["zeug"] }),
  change({ name: "geteilt", Type: END, run: "alt", NextRun: "neu" }),
  change({ name: "neuer Lauf", Type: OTHER, Items: ["neu"] }),
  change({ name: "Marke", Type: OTHER, Items: [new ParaComment()] }),
];

/** Was „Rückgängig“ zurücknimmt, wenn nach dem eigenen Kommentar noch `later` kam. */
const undone = (own: ReturnType<typeof change>[], later: ReturnType<typeof change>[]) => {
  const history = {
    Changes: [change({ name: "davor", Type: OTHER }), ...own, ...later] as unknown[],
    OwnRanges: [
      { Position: 0, Length: 1 },
      { Position: 1, Length: own.length },
    ],
    SyncIndex: 0,
    AddOwnChanges: () => {},
    // Wie die Engine: der letzte Bereich, von hinten.
    GetReverseOwnChanges(): unknown[] {
      const range = this.OwnRanges.pop();
      if (!range) return [];
      return this.Changes.slice(range.Position, range.Position + range.Length)
        .reverse()
        .map((each) => (each as { name: string }).name);
    },
  };
  keepCommentSplits({
    AscDFH: { historyitem_ParaRun_OnStartSplit: START, historyitem_ParaRun_OnEndSplit: END },
    AscCommon: { ParaComment, CollaborativeEditing: { CoHistory: history } },
  });
  const names = history.GetReverseOwnChanges();
  return { names, left: history.OwnRanges };
};

const ALL = ["Marke", "neuer Lauf", "geteilt", "nimmt heraus", "teilt", "Kommentar"];

describe("keepCommentSplits", () => {
  it("takes back everything when nobody has changed the runs since", () => {
    const elsewhere = change({ name: "fremd", Type: OTHER, run: "anderer Lauf", Items: ["x"] });
    const undoneAlready = change({ name: "eigen", Type: OTHER, run: "neu", Items: ["x"], reverted: true });
    expect(undone(comment(), []).names).toEqual(ALL);
    expect(undone(comment(), [elsewhere, undoneAlready]).names).toEqual(ALL);
  });

  it.each(["alt", "neu"])("leaves the run split when someone has changed “%s” since", (run) => {
    const later = change({ name: "fremd", Type: OTHER, run, Items: ["x"] });
    const { names, left } = undone(comment(), [later]);
    expect(names).toEqual(["Marke", "Kommentar"]);
    expect(left).toEqual([{ Position: 0, Length: 1 }]);
  });

  // Enter am Rand eines Laufs teilt ihn, ohne etwas herauszunehmen, und nimmt den nächsten aus dem Absatz.
  it.each([
    ["taken a run out of the paragraph", { Type: OTHER, Items: ["neu"] }],
    ["split a run at its edge", { Type: START, run: "alt", NextRun: "anderer" }],
    ["formatted a run", { Type: OTHER, run: "neu" }],
  ])("leaves the run split when someone has %s since", (_what, later) => {
    expect(undone(comment(), [change({ name: "fremd", ...later })]).names).toEqual(["Marke", "Kommentar"]);
  });

  it("still takes back a split that was not for a comment", () => {
    const later = change({ name: "fremd", Type: OTHER, run: "neu", Items: ["x"] });
    const own = comment().slice(0, -1);
    expect(undone(own, [later]).names).toEqual(ALL.slice(1));
  });
});
