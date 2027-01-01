import { describe, expect, it } from "vitest";
import type { State, Step } from "../src/comment-changes";
import { applyToAnnotation, mergePdfCommentChanges } from "../src/pdf-comment-changes";

/**
 * Der erste Kommentar an einer beantworteten Form ohne Text (pdf-replies.ts), während jemand ihre leere Karte löscht
 * (#542). Anders als eine Notiz bleibt die Form dabei stehen.
 */

const SHAPE = "form";
type Data = {
  m_sText: string;
  m_sUserId: string | undefined;
  m_sOOTime: string;
  m_sUserData: string;
  m_aReplies: Data[];
};
const entry = (text: string, id = SHAPE, ...replies: Data[]): Data => ({
  m_sText: text,
  m_sUserId: text || undefined,
  m_sOOTime: text && "1",
  m_sUserData: id,
  m_aReplies: replies,
});
const textsOf = (data: State) => {
  const comment = data as Data | undefined;
  return comment ? [comment.m_sText, ...comment.m_aReplies.map(({ m_sText }) => m_sText)] : [];
};

const CARL = entry("Carl", "carl");
const [EMPTY, ANNA, BEN] = [entry("", SHAPE, CARL), entry("Anna", SHAPE, CARL), entry("Ben")];
const fill: Step<State> = { from: EMPTY, to: ANNA };
const gone: Step<State> = { from: EMPTY, to: undefined };
const undone = ({ from, to }: Step<State>): Step<State> => ({ from: to, to: from });

describe("the first comment on an answered shape without a text, deleted at the same moment", () => {
  const play = (steps: Step<State>[], isNote = false) =>
    textsOf(steps.reduce<State>(applyToAnnotation(SHAPE, isNote), EMPTY));

  it("leaves the answers when the deletion is undone and then the comment", () => {
    const alone = { from: undefined, to: entry("Anna") };
    expect(play([gone, alone, undone(gone), undone(alone)])).toEqual(["", "Carl"]);
  });

  it("leaves no empty card when it is undone, in either order", () => {
    for (const both of [
      [gone, fill],
      [fill, gone],
    ])
      expect(play([...both, undone(fill)])).toEqual([]);
  });

  it("keeps the card while one of two answers is left", () => {
    const both = entry("", SHAPE, CARL, entry("Ja", "ja"));
    const first = { from: both, to: entry("Anna", SHAPE, ...both.m_aReplies) };
    expect(play([first, { from: both, to: EMPTY }, undone(first)])).toEqual(["", "Carl"]);
  });

  // Die Notiz steht noch auf der Seite und behält deshalb ihre Karte.
  it("keeps the card of a note whose only answer was taken back", () => {
    const answerUndone = { from: EMPTY, to: entry("") };
    expect(play([fill, answerUndone, undone(fill)], true)).toEqual([""]);
  });
});

/** common/HistoryCommon.js CChangesBaseProperty, soweit mergeChanges ihn braucht. */
const createChange = () =>
  class {
    readonly Type = 1;
    constructor(
      readonly Class: { data: State },
      readonly Old: State,
      readonly New: State,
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

/** Der Stand nach den eigenen und danach den fremden Schritten; `isSent`: ob die eigenen schon am Relay sind. */
const seen = (own: Step<State>[], foreign: Step<State>[], { isSent = false, isNote = false }) => {
  const Change = createChange();
  class CCommentData {
    Read_FromAscCommentData(data: object) {
      Object.assign(this, data);
    }
  }
  mergePdfCommentChanges({
    AscCommon: { CCommentData, History: { TurnOff: () => {}, TurnOn: () => {} } },
    AscDFH: { historyitem_Pdf_Annot_Comment_Data: 1, changesFactory: { 1: Change } },
  } as never);
  const annotation = {
    Id: SHAPE,
    data: own.at(-1)?.to as State,
    GetAscCommentData() {
      return this.data;
    },
    GetReplies: () => [],
    IsComment: () => isNote,
    IsUseContentAsComment: () => true,
    SetModDate: () => {},
    SetAuthor: () => {},
    SetUserId: () => {},
  };
  const unsent = isSent ? [] : own.map(({ from, to }) => new Change(annotation, from, to));
  for (const { from, to } of foreign) {
    const change = new Change(annotation, from, to);
    for (const step of unsent) change.Merge(step);
    change.Redo();
  }
  return textsOf(annotation.data);
};

describe("mergePdfCommentChanges on a text that was empty", () => {
  it("shows both the same when a deletion and a new comment meet a first comment not sent yet", () => {
    const bens = [gone, { from: undefined, to: BEN }];
    expect(seen(bens, [fill], { isSent: true })).toEqual(["Ben", "Anna"]);
    expect(seen([fill], bens, {})).toEqual(["Ben", "Anna"]);
  });

  it("asks the annotation whether it is a note", () => {
    const withoutAnswer = [{ from: EMPTY, to: entry("Anna") }];
    expect(seen(withoutAnswer, [undone(fill)], { isSent: true, isNote: true })).toEqual([""]);
    expect(seen(withoutAnswer, [undone(fill)], { isSent: true })).toEqual([]);
  });
});
