import { describe, expect, it } from "vitest";
import type { State, Step } from "../src/comment-changes";
import { applyToAnnotation, mergePdfCommentChanges } from "../src/pdf-comment-changes";
import { pdfCommentApi } from "../src/pdf-comments";
import { removeTextWithComment } from "../src/pdf-notes";
import { fakeCommentData } from "./fake-engine";

const SHAPE = "form";

type Data = {
  m_sText: string;
  m_sUserId: string;
  m_sOOTime: string;
  m_sUserData: string;
  m_aReplies: Data[];
};
/** Wie word/Editor/Comments.js `CCommentData`; der Kommentar einer Form trägt deren Kennung. */
const entry = (text: string, id = SHAPE, ...replies: Data[]): Data => ({
  m_sText: text,
  m_sUserId: text.split(" ")[0] ?? "",
  m_sOOTime: "1",
  m_sUserData: id,
  m_aReplies: replies,
});
const textsOf = (data: State) => {
  const comment = data as Data | undefined;
  return comment ? [comment.m_sText, ...comment.m_aReplies.map(({ m_sText }) => m_sText)] : [];
};

const [ANNA, BEN] = [entry("Anna"), entry("Ben")];
const apply = applyToAnnotation(SHAPE);
const add = (to: Data): Step<State> => ({ from: undefined, to });
const remove = (from: Data): Step<State> => ({ from, to: undefined });
const play = (...steps: Step<State>[]) => steps.reduce<State>(apply, undefined);

describe("applyToAnnotation", () => {
  it("turns the second first comment into an answer, once", () => {
    expect(textsOf(play(add(ANNA), add(BEN)))).toEqual(["Anna", "Ben"]);
    expect(textsOf(play(add(ANNA), add(BEN), add(BEN), add(ANNA)))).toEqual(["Anna", "Ben"]);
  });

  it("puts the second one in place of the first when only that is taken away", () => {
    const left = play(add(ANNA), add(BEN), remove(ANNA));
    expect(left).toMatchObject({ m_sText: "Ben", m_sUserId: "Ben", m_sUserData: SHAPE, m_aReplies: [] });
    expect(apply(left, remove(BEN))).toBeUndefined();
  });

  it("takes away the second one alone", () => {
    expect(textsOf(play(add(ANNA), add(BEN), remove(BEN)))).toEqual(["Anna"]);
  });

  it("takes the whole thread away when its deletion knew both", () => {
    const both = play(add(ANNA), add(BEN)) as Data;
    expect(apply(both, remove(both))).toBeUndefined();
  });

  it("takes an answer with the comment, as before, and keeps the answers to the second one", () => {
    const answered = (first: Data, text: string) => ({
      from: first,
      to: entry(first.m_sText, SHAPE, entry(text, text)),
    });
    expect(play(add(ANNA), answered(ANNA, "Ja"), remove(ANNA))).toBeUndefined();
    const left = play(add(ANNA), add(BEN), answered(BEN, "Nein"), remove(ANNA));
    expect(textsOf(left)).toEqual(["Ben", "Nein"]);
  });

  it("brings a deleted comment back beside a new one", () => {
    const thread = entry("Anna", SHAPE, entry("Ja", "ja"));
    expect(textsOf(play(add(BEN), add(thread)))).toEqual(["Ben", "Anna", "Ja"]);
  });

  it("keeps the own ID of a comment on a text box", () => {
    const [anna, ben] = [entry("Anna", "a"), entry("Ben", "b")];
    const both = play(add(anna), add(ben)) as Data;
    expect(both.m_sUserData).toBe("a");
    const left = apply(both, remove(anna)) as Data;
    expect(left.m_sUserData).toBe(both.m_aReplies[0]?.m_sUserData);
    expect(apply(left, remove(ben))).toBeUndefined();
  });
});

/** common/HistoryCommon.js `CChangesBaseProperty` an einer Form, die ihren Kommentar in `data` hält. */
const createChange = () =>
  class Change {
    readonly Type = 1;
    constructor(
      readonly Class: { data: State },
      public Old: State,
      public New: State,
    ) {}
    Undo() {
      this.Class.data = this.Old;
    }
    Redo() {
      this.Class.data = this.New;
    }
    Merge(_own: unknown) {
      return false;
    }
  };

class CCommentData {
  Read_FromAscCommentData(data: object) {
    Object.assign(this, data);
  }
}
const History = { TurnOff: () => {}, TurnOn: () => {} };
const setup = () => {
  const Change = createChange();
  mergePdfCommentChanges({
    AscCommon: { CCommentData, History },
    AscDFH: { historyitem_Pdf_Annot_Comment_Data: 1, changesFactory: { 1: Change } },
  } as never);
  return Change;
};
const shape = () => ({
  Id: SHAPE,
  data: undefined as State,
  GetAscCommentData() {
    return this.data;
  },
  GetReplies: () => [],
  IsUseContentAsComment: () => true,
  SetModDate: () => {},
  SetAuthor: () => {},
  SetUserId: () => {},
});

/** Zufall mit festem Startwert (mulberry32). */
const randomFrom = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

describe("mergePdfCommentChanges", () => {
  it("shows two people the same, whatever they do to a shape at the same moment", () => {
    for (let seed = 0; seed < 2_000; seed++) {
      const Change = setup();
      const random = randomFrom(seed);
      const log: { by: number; step: Step<State> }[] = [];
      const people = ["Anna", "Ben"].map((name) => ({
        name,
        shape: shape(),
        unsent: [] as InstanceType<typeof Change>[],
        read: 0,
      }));
      const act = (person: (typeof people)[number], count: number) => {
        const current = person.shape.data as Data | undefined;
        const id = `${person.name} ${count}`;
        const next = () => {
          if (!current) return { ...entry(id), m_sOOTime: String(count) };
          if (random() < 0.4) return undefined;
          return { ...current, m_aReplies: [...current.m_aReplies, entry(id, id)] };
        };
        const last = person.unsent.at(-1);
        if (last && random() < 0.3) {
          last.Undo();
          person.unsent.pop();
          return;
        }
        const own = new Change(person.shape, current, next());
        person.shape.data = own.New;
        person.unsent.push(own);
      };
      const sync = (person: (typeof people)[number], by: number) => {
        for (const { by: author, step } of log.slice(person.read)) {
          if (author === by) continue;
          const foreign = new Change(person.shape, step.from, step.to);
          for (const own of person.unsent) foreign.Merge(own);
          foreign.Redo();
        }
        log.push(...person.unsent.splice(0).map(({ Old, New }) => ({ by, step: { from: Old, to: New } })));
        person.read = log.length;
      };
      for (let count = 0; count < 12; count++) {
        const by = random() < 0.5 ? 0 : 1;
        const person = people[by] as (typeof people)[number];
        if (random() < 0.7) act(person, count);
        else sync(person, by);
      }
      for (const by of [0, 1, 0]) sync(people[by] as (typeof people)[number], by);
      const [anna, ben] = people.map((person) => textsOf(person.shape.data));
      expect(anna, `seed ${seed}`).toEqual(ben);
      // Auch wer dazukommt und alles noch einmal abspielt.
      expect(textsOf(play(...log.map(({ step }) => step))), `replay ${seed}`).toEqual(anna);
    }
  });
});

describe("the first comment on a shape", () => {
  const pressed = (contents: string | undefined, isComment = true) => {
    const called: string[] = [];
    const annotation = {
      GetId: () => SHAPE,
      GetContents: () => contents,
      IsUseContentAsComment: () => isComment,
    };
    const calls = {
      asc_addComment: () => void called.push("add"),
      asc_changeComment: (id: string, data: { asc_getUserData(): string }) =>
        called.push(`change ${id} ${data.asc_getUserData()}`),
    };
    const doc = { mouseDownAnnot: annotation, CheckComment: () => {} };
    pdfCommentApi({ getPDFDoc: () => doc } as never, calls as never).asc_addComment(fakeCommentData());
    return called;
  };

  it("is one change with the ID of the shape", () => {
    expect(pressed(undefined)).toEqual([`change ${SHAPE} ${SHAPE}`]);
  });

  it("stays with the engine where a text is there or belongs to the page", () => {
    expect([pressed("Frage"), pressed(""), pressed(undefined, false)]).toEqual([["add"], ["add"], ["add"]]);
  });
});

describe("removeTextWithComment", () => {
  const KINDS = ["Base", "FreeText", "Line", "Square", "Circle", "Ink", "Polygon", "PolyLine", "Stamp"];
  const annotationOf = (isComment: boolean, time?: string) => {
    const prototype = {
      text: "Text" as string | undefined,
      time,
      EditCommentData(_data: unknown) {},
      IsUseContentAsComment: () => isComment,
      SetContents(text: string | undefined) {
        this.text = text;
      },
      GetModDate() {
        return this.time;
      },
      SetModDate(value: string | undefined) {
        this.time = value;
      },
    };
    const AscPDF = Object.fromEntries(
      KINDS.map((kind) => [`CAnnotation${kind}`, { prototype: { ...prototype } }]),
    );
    removeTextWithComment({ AscCommon: { History }, AscPDF } as never);
    return (AscPDF.CAnnotationSquare as { prototype: typeof prototype }).prototype;
  };

  it("empties a shape, but not a text box", () => {
    for (const [isComment, text] of [
      [true, undefined],
      [false, "Text"],
    ] as const) {
      const annotation = annotationOf(isComment);
      annotation.EditCommentData(undefined);
      expect(annotation.text).toBe(text);
    }
  });

  it("leaves a comment without a date without one", () => {
    for (const [before, after] of [
      ["", undefined],
      ["0", undefined],
      ["5", "5"],
    ] as const) {
      const annotation = annotationOf(true, before);
      annotation.EditCommentData({});
      expect(annotation.time).toBe(after);
      expect(annotation.text).toBe("Text");
    }
  });
});
