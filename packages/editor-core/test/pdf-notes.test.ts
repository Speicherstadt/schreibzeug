import { describe, expect, it } from "vitest";
import { addAnswersLast, reportOpenNotes, reportResolvedAnswers, saveReopenedNotes } from "../src/pdf-notes";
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

const STATES = { Accepted: 2, Completed: 5, None: 6, Unknown: 7 };

describe("reportResolvedAnswers", () => {
  /** Eine Anmerkung mit einer Antwort, die mit diesem Stand in der Datei steht. */
  const answeredWith = (State?: number) => {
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
    const AscPDF = {
      TEXT_ANNOT_STATE: STATES,
      ReadAnnotReplyJSON: (_answered: unknown, _reply: object) => {
        replies.push(answer);
      },
      ...Object.fromEntries(
        ["Base", "FreeText", "Line", "Square", "Circle", "Ink", "Polygon", "PolyLine", "Stamp"].map(
          (name) => [`CAnnotation${name}`, kind()],
        ),
      ),
      CAnnotationSquare: kind(),
    };
    reportResolvedAnswers({ AscPDF } as never);
    const annotation = AscPDF.CAnnotationSquare.prototype;
    if (State !== undefined) AscPDF.ReadAnnotReplyJSON(annotation, State < 0 ? {} : { State });
    return annotation.GetAscCommentData().asc_getSolved();
  };

  it("reports a comment as resolved whose answers stand so in the file", () => {
    expect(answeredWith(STATES.Accepted)).toBe(true);
    expect(answeredWith(STATES.Completed)).toBe(true);
  });

  it("reports one as open with another state, without any, and without answers", () => {
    expect(answeredWith(STATES.None)).toBe(false);
    expect(answeredWith(-1)).toBe(false);
    expect(answeredWith()).toBe(false);
  });
});

describe("saveReopenedNotes", () => {
  it("writes a reopened note as None, and nothing for one that never had a state", () => {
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
    note.SetState(STATES.Unknown);
    expect(note.state).toBe(STATES.Unknown);
    note.SetState(STATES.Accepted);
    expect(note.state).toBe(STATES.Accepted);
    note.SetState(STATES.Unknown);
    expect(note.state).toBe(STATES.None);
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
