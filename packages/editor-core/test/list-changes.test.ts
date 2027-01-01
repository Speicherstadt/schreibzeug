import { describe, expect, it } from "vitest";
import { type ListChange, mergeSlideCommentLists } from "../src/list-changes";

const [ADD, REMOVE] = [1, 2];

type Comment = { text: string };
type Slide = { comments: Comment[]; m_oContentChanges: { m_aChanges: never[] } };

/** Wie sdkjs common/Drawings/DrawingsChanges.js: Es zählt nur die Stelle. `shown` ist die Spalte mit den Kommentaren. */
const setup = () => {
  const shown = new Set<string>();
  class Change implements ListChange {
    readonly UseArray = false;
    readonly PosArray = [];
    constructor(
      readonly Class: Slide,
      readonly Type: number,
      readonly Pos: number,
      readonly Items: Comment[],
      readonly isAdd = Type === ADD,
    ) {}
    IsAdd() {
      return this.isAdd;
    }
    private_GetChangedArray() {
      return this.Class.comments;
    }
    Load() {
      this.Redo();
    }
    Undo() {
      if (this.isAdd) this.Class.comments.splice(this.Pos, 1);
      else this.Class.comments.splice(this.Pos, 0, ...this.Items);
    }
    Redo() {
      if (this.isAdd) this.Class.comments.splice(this.Pos, 0, ...this.Items);
      else this.Class.comments.splice(this.Pos, 1);
    }
    RefreshRecalcData() {}
    Merge(_own: ListChange) {
      return true;
    }
    addToInterface() {
      for (const { text } of this.Items) shown.add(text);
    }
    removeFromInterface() {
      for (const { text } of this.Items) shown.delete(text);
    }
  }
  mergeSlideCommentLists({
    AscDFH: {
      CChangesDrawingsContentComments: Change,
      historyitem_SlideCommentsAddComment: ADD,
      historyitem_SlideCommentsRemoveComment: REMOVE,
    },
  });
  const [one, two, three, four, five] = ["1", "2", "3", "4", "5"].map((text) => ({ text })) as [
    Comment,
    Comment,
    Comment,
    Comment,
    Comment,
  ];
  /** Eine Person mit ihrem Stand der Folie. Die Kommentare selbst sind bei allen dieselben. */
  const person = (...comments: Comment[]) => {
    const slide: Slide = { comments, m_oContentChanges: { m_aChanges: [] } };
    const make = (type: number, place: number, comment: Comment) => new Change(slide, type, place, [comment]);
    return {
      state: () => slide.comments.map(({ text }) => text).join(""),
      add: (comment: Comment) => {
        const own = make(ADD, slide.comments.length, comment);
        own.Redo();
        return own;
      },
      remove: (comment: Comment) => {
        const own = make(REMOVE, slide.comments.indexOf(comment), comment);
        own.Redo();
        return own;
      },
      /** Spielt ein, was jemand anderes gesendet hat, neben den eigenen, noch nicht gesendeten Schritten. */
      hear: (sent: Change[], unsent: Change[] = []) => {
        for (const { Type, Pos, Items, isAdd } of sent) {
          const foreign = new Change(slide, Type, Pos, Items, isAdd);
          for (const own of unsent) foreign.Merge(own);
          foreign.Load();
        }
      },
      reverse: (own: Change) => {
        const back = new Change(slide, own.Type, own.Pos, own.Items, !own.isAdd);
        back.Load();
        return back;
      },
    };
  };
  return { person, shown, comments: [one, two, three, four, five] as const };
};

describe("mergeSlideCommentLists", () => {
  it("removes the comments two people delete at the same moment, and no other", () => {
    const { person, comments } = setup();
    const [one, two, three] = comments;
    const [anna, ben] = [person(one, two, three), person(one, two, three)];
    const [annas, bens] = [anna.remove(one), ben.remove(two)];
    ben.hear([annas], [bens]);
    anna.hear([bens]);
    expect([anna.state(), ben.state()]).toEqual(["3", "3"]);
  });

  it("puts what two people add at the same moment in the order of the relay", () => {
    const { person, comments } = setup();
    const [one, two, three, four, five] = comments;
    const [anna, ben] = [person(one, two, three), person(one, two, three)];
    const annas = [anna.remove(three), anna.add(four)];
    const bens = [ben.remove(one), ben.add(five)];
    ben.hear(annas, bens);
    anna.hear(bens);
    expect(anna.state()).toBe(ben.state());
    expect([...anna.state()].sort().join("")).toBe("245");
  });

  it("undoes only the own comment, after others changed the list", () => {
    const { person, comments } = setup();
    const [one, two, three, four, five] = comments;
    const [anna, ben] = [person(one, two, three), person(one, two, three)];
    const annas = anna.add(four);
    ben.hear([annas]);
    anna.hear([ben.add(five), ben.remove(one)]);
    ben.hear([anna.reverse(annas)]);
    expect([anna.state(), ben.state()]).toEqual(["235", "235"]);
  });

  it("brings a comment back once when both deleted it and both undo", () => {
    const { person, comments } = setup();
    const [one, two] = comments;
    const [anna, ben] = [person(one, two), person(one, two)];
    const [annas, bens] = [anna.remove(one), ben.remove(one)];
    ben.hear([annas], [bens]);
    anna.hear([bens]);
    ben.hear([anna.reverse(annas)]);
    anna.hear([ben.reverse(bens)]);
    expect([anna.state(), ben.state()]).toEqual(["12", "12"]);
  });

  it("takes back an own step not sent yet by the comment, not by its old place", () => {
    const { person, comments } = setup();
    const [one, two, three, four] = comments;
    const [anna, ben] = [person(one, two, three), person(one, two, three)];
    const own = [anna.remove(two), anna.add(four)] as const;
    anna.hear([ben.remove(one)], [...own]);
    own[1].Undo();
    expect(anna.state()).toBe("3");
    own[0].Undo();
    expect(anna.state()).toBe("23");
    own[0].Redo();
    expect(anna.state()).toBe("3");
  });

  it("does not put a step back that is undone when the change of others arrives", () => {
    const { person, comments } = setup();
    const [one, two, three] = comments;
    const [anna, ben] = [person(one, two, three), person(one, two, three)];
    const own = anna.remove(two);
    own.Undo();
    anna.hear([ben.remove(one)], [own]);
    expect(anna.state()).toBe("23");
  });

  it("keeps a step that is redone below the change of others", () => {
    const { person, comments } = setup();
    const [one, two, three, four] = comments;
    const [anna, ben] = [person(one, two, three), person(one, two, three)];
    const own = anna.add(four);
    own.Undo();
    own.Redo();
    const bens = ben.add({ text: "5" });
    anna.hear([bens], [own]);
    ben.hear([own]);
    // Bens kam zuerst am Relay an, Annas danach an dieselbe Stelle.
    expect([anna.state(), ben.state()]).toEqual(["12345", "12345"]);
  });

  it("does not show a comment again that is deleted here", () => {
    const { person, shown, comments } = setup();
    const [one, two] = comments;
    const [anna, ben] = [person(one, two), person(one, two)];
    const bens = ben.remove(one);
    anna.hear([bens]);
    anna.hear([ben.reverse(bens)]);
    expect([...shown]).toEqual(["1"]);
    const own = anna.remove(one);
    anna.hear([ben.reverse(bens)], [own]);
    expect([...shown]).toEqual([]);
    expect(anna.state()).toBe("2");
  });
});
