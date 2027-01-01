import { describe, expect, it } from "vitest";
import {
  addAnswersLast,
  reportFilledNotes,
  reportOpenNotes,
  reportResolvedAnswers,
  saveReopenedNotes,
  shareAnswerIds,
  shareStateWithComment,
} from "../src/pdf-notes";
import { fakeCommentData } from "./fake-engine";

/** Was die Engine zu einer Notiz meldet, deren Stand sie als `solved` liest; ohne Text meldet sie nichts. */
const reported = (solved: boolean | undefined, hasText = true) => {
  const data = fakeCommentData();
  data.asc_putSolved(solved as boolean);
  const prototype = { GetAscCommentData: () => (hasText ? data : undefined) };
  reportOpenNotes({ AscPDF: { CAnnotationText: { prototype } } } as never);
  return prototype.GetAscCommentData();
};

describe("reportOpenNotes", () => {
  it("reports a note that is not resolved as open, not as undefined", () => {
    expect(reported(undefined)?.asc_getSolved()).toBe(false);
    expect(reported(false)?.asc_getSolved()).toBe(false);
  });

  it("leaves a resolved note and a note without text as they are", () => {
    expect(reported(true)?.asc_getSolved()).toBe(true);
    expect(reported(undefined, false)).toBeUndefined();
  });
});

const STATES = { Accepted: 2, Rejected: 3, Completed: 5, None: 6, Unknown: 7 };

const KINDS = ["Base", "FreeText", "Line", "Square", "Circle", "Ink", "Polygon", "PolyLine", "Stamp"];

describe("reportResolvedAnswers", () => {
  /** Eine Anmerkung mit einer Antwort, die mit diesem Stand in der Datei steht. */
  const answeredWith = (State?: number, on = "Square") => {
    let state: number | undefined;
    const answer = {
      GetState: () => state,
      SetState: (value: number) => {
        state = value;
      },
    };
    const replies: Array<typeof answer> = [];
    const data = fakeCommentData();
    const kind = () => ({ prototype: { GetReplies: () => replies, GetAscCommentData: () => data } });
    const kinds = Object.fromEntries(KINDS.map((name) => [`CAnnotation${name}`, kind()]));
    const AscPDF = {
      TEXT_ANNOT_STATE: STATES,
      ReadAnnotReplyJSON: (_answered: unknown, _reply: object) => {
        replies.push(answer);
      },
      ...kinds,
    };
    reportResolvedAnswers({ AscPDF } as never);
    const annotation = (kinds[`CAnnotation${on}`] ?? kind()).prototype;
    if (State !== undefined) AscPDF.ReadAnnotReplyJSON(annotation, State < 0 ? {} : { State });
    return annotation.GetAscCommentData().asc_getSolved();
  };

  it("reports a comment as resolved whose answers stand so in the file", () => {
    expect(answeredWith(STATES.Accepted)).toBe(true);
    expect(answeredWith(STATES.Completed)).toBe(true);
  });

  it.each(KINDS)("does so for %s", (on) => {
    expect(answeredWith(STATES.Accepted, on)).toBe(true);
  });

  it("reports one as open with another state, without any, and without answers", () => {
    expect(answeredWith(STATES.None)).toBe(false);
    expect(answeredWith(-1)).toBe(false);
    expect(answeredWith()).toBe(false);
  });
});

describe("saveReopenedNotes", () => {
  /** Eine Notiz mit diesem Stand; `set` setzt wie die Engine nacheinander diese Stände. */
  const set = (from: number | undefined, ...states: number[]) => {
    const prototype = {
      state: undefined as number | undefined,
      GetState() {
        return this.state;
      },
      SetState(state: number) {
        this.state = state;
      },
    };
    saveReopenedNotes({ AscPDF: { TEXT_ANNOT_STATE: STATES, CAnnotationText: { prototype } } } as never);
    const note = Object.create(prototype) as typeof prototype;
    note.state = from;
    for (const state of states) note.SetState(state);
    return note.state;
  };

  it("writes a reopened note as None, and keeps it so", () => {
    expect(set(undefined, STATES.Accepted)).toBe(STATES.Accepted);
    expect(set(STATES.Accepted, STATES.Unknown)).toBe(STATES.None);
    expect(set(STATES.Completed, STATES.Unknown, STATES.Unknown)).toBe(STATES.None);
  });

  it("writes none for a note that was never resolved, however often it is answered", () => {
    expect(set(undefined, STATES.Unknown, STATES.Unknown)).toBe(STATES.Unknown);
  });

  it("leaves other states to the engine, such as Rejected from another program", () => {
    expect(set(STATES.Rejected, STATES.Unknown)).toBe(STATES.Unknown);
  });
});

describe("addAnswersLast", () => {
  it("counts the comment of a text box as its first answer, and leaves other places alone", () => {
    const added: unknown[] = [];
    const kind = (textIsComment: boolean) => ({
      prototype: {
        IsUseContentAsComment: () => textIsComment,
        AddReplyByCommentData: (_data: object, index?: number) => {
          added.push(index);
        },
      },
    });
    const AscPDF = { CAnnotationFreeText: kind(false), CAnnotationLine: kind(true) };
    addAnswersLast({ AscPDF } as never);
    AscPDF.CAnnotationFreeText.prototype.AddReplyByCommentData({}, 1);
    AscPDF.CAnnotationFreeText.prototype.AddReplyByCommentData({});
    AscPDF.CAnnotationLine.prototype.AddReplyByCommentData({}, 1);
    expect(added).toEqual([2, undefined, 1]);
  });
});

describe("shareAnswerIds", () => {
  type Data = { m_sUserData?: string; SetUserData(id: string): void };

  /** Legt eine Antwort mit dieser Kennung an, wie die Engine: mit einer eigenen, die nur örtlich gilt. */
  const add = (id?: string, on = "Square") => {
    const replies = [{ Id: "off_1" }];
    const kind = () => ({
      prototype: {
        GetReplies: () => replies,
        AddReplyByCommentData: (data: Data) => {
          replies.push({ Id: "off_2" });
          data.SetUserData("off_2");
        },
      },
    });
    const AscPDF = Object.fromEntries(KINDS.map((name) => [`CAnnotation${name}`, kind()]));
    shareAnswerIds({ AscPDF } as never);
    const data: Data = {
      ...(id !== undefined && { m_sUserData: id }),
      SetUserData(value) {
        this.m_sUserData = value;
      },
    };
    AscPDF[`CAnnotation${on}`]?.prototype.AddReplyByCommentData(data);
    return { ids: replies.map(({ Id }) => Id), tag: data.m_sUserData };
  };

  it("keeps the id an answer came with, the same for everyone", () => {
    expect(add("guid")).toEqual({ ids: ["off_1", "guid"], tag: "guid" });
  });

  it.each(KINDS)("does so for %s", (on) => {
    expect(add("guid", on)).toEqual({ ids: ["off_1", "guid"], tag: "guid" });
  });

  it("leaves the engine's own id to an answer without one", () => {
    expect(add()).toEqual({ ids: ["off_1", "off_2"], tag: "off_2" });
    expect(add("")).toEqual({ ids: ["off_1", "off_2"], tag: "off_2" });
  });
});

describe("shareStateWithComment", () => {
  it("records the change of the comment, but not the state on its own", () => {
    const [COMMENT_DATA, STATE] = [1, 2];
    const recorded: number[] = [];
    const add = ({ Type }: { Type: number }) => void recorded.push(Type);
    const AscCommon = { History: { Add: add } };
    const prototype = {
      EditCommentData: () => {
        AscCommon.History.Add({ Type: COMMENT_DATA });
        AscCommon.History.Add({ Type: STATE });
      },
    };
    const AscDFH = { historyitem_Pdf_Text_Annot_State: STATE };
    shareStateWithComment({ AscCommon, AscDFH, AscPDF: { CAnnotationBase: { prototype } } } as never);
    prototype.EditCommentData();
    expect(recorded).toEqual([COMMENT_DATA]);
    // Sonst trägt eine Änderung den Stand weiter, etwa an einer eingefügten Notiz.
    expect(AscCommon.History.Add).toBe(add);
  });
});

describe("reportFilledNotes", () => {
  /** Setzt den Text wie die Engine beim Wiederholen und bei den anderen und nennt, was danach gemeldet ist. */
  const fill = (before: string | undefined, text: string | undefined, isComment = true) => {
    const CONTENTS = 7;
    const reported: unknown[] = [];
    const annotation = {
      _contents: before,
      IsUseContentAsComment: () => isComment,
      GetDocument: () => ({
        CheckComment: (given: { _contents?: string }) => reported.push(given._contents),
      }),
    };
    const prototype = {
      Class: annotation,
      private_SetValue: (value: string | undefined) => {
        annotation._contents = value;
      },
    };
    const changesFactory = { [CONTENTS]: { prototype } };
    reportFilledNotes({ AscDFH: { historyitem_Pdf_Annot_Contents: CONTENTS, changesFactory } } as never);
    prototype.private_SetValue(text);
    return reported;
  };

  it("reports a comment whose text was empty, once the text is there", () => {
    expect(fill("", "Bitte prüfen")).toEqual(["Bitte prüfen"]);
  });

  it("leaves to the engine what it reports itself, and what is no comment", () => {
    expect(fill(undefined, "Bitte prüfen")).toEqual([]);
    expect(fill("", undefined)).toEqual([]);
    expect(fill("", "Ort", false)).toEqual([]);
  });
});
