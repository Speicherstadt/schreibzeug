import { describe, expect, it } from "vitest";
import { mergeCellCommentChanges, mergeCommentChanges, mergePdfCommentChanges } from "../src/comment-changes";

/** Was `comment-changes.test.ts` offen lässt: Zeilen, ohne die dort alles grün blieb (Gegenprobe zu #511). */

const COMMENT = 1;
const OTHER = 2;

type Reply = { m_sUserId: string; m_sText: string; m_sUserData?: string };

/** Wie `CCommentData`: Methoden am Prototyp und, wie `Copy` in word/Editor/Comments.js, am Objekt selbst. */
class CommentData {
  readonly m_sText = "Frage";
  m_aReplies: Reply[];
  readonly Copy = () => this;
  constructor(...replies: Reply[]) {
    this.m_aReplies = replies;
  }
  GetText() {
    return this.m_sText;
  }
  Read_FromAscCommentData(data: CommentData) {
    this.m_aReplies = data.m_aReplies;
  }
}
const by = (m_sUserId: string, m_sText: string, m_sUserData = ""): Reply => ({
  m_sUserId,
  m_sText,
  m_sUserData,
});
const question = (...replies: Reply[]) => new CommentData(...replies);

type Comment = { Data: CommentData | undefined };
const threadOf = ({ Data }: Comment) =>
  Data?.m_aReplies.map(({ m_sUserId, m_sText }) => `${m_sUserId}: ${m_sText}`);

const createChange = () =>
  class Change {
    constructor(
      readonly Class: Comment,
      public Old: CommentData | undefined,
      public New: CommentData | undefined,
      readonly Type = COMMENT,
    ) {}
    Undo() {
      this.Class.Data = this.Old;
    }
    Redo() {
      this.Class.Data = this.New;
    }
    Merge(own: Change) {
      return own.Class !== this.Class || own.Type !== this.Type;
    }
  };

const setup = () => {
  const Change = createChange();
  mergeCommentChanges(
    {
      AscCommon: { CLock: { prototype: { Check: () => {} } } },
      AscDFH: { historyitem_Comment_Change: COMMENT, changesFactory: { [COMMENT]: Change } },
    } as never,
    { asc_changeComment: () => {} },
  );
  return Change;
};

const [ANNA, BEN, BEN_AGAIN] = [by("Anna", "Ja"), by("Ben", "Ja"), by("Ben", "Doch nicht")];

describe("mergeCommentChanges", () => {
  it("keeps the same words of two people apart", () => {
    const Change = setup();
    const comment = { Data: question(BEN) };
    new Change(comment, question(), question(ANNA)).Redo();
    expect(threadOf(comment)).toEqual(["Ben: Ja", "Anna: Ja"]);
  });

  // Nach einem Abriss steht dieselbe Änderung zweimal im Log (docs/collaboration.md, One saves at a time).
  it("adds an answer once, even if its change arrives twice", () => {
    const Change = setup();
    const comment = { Data: question() };
    for (let time = 0; time < 2; time++) new Change(comment, question(), question(ANNA)).Redo();
    expect(threadOf(comment)).toEqual(["Anna: Ja"]);
  });

  it("puts an answer of someone else before all own ones not sent yet", () => {
    const Change = setup();
    const comment = { Data: question(BEN, BEN_AGAIN) };
    const foreign = new Change(comment, question(), question(ANNA));
    foreign.Merge(new Change(comment, question(), question(BEN)));
    foreign.Merge(new Change(comment, question(BEN), question(BEN, BEN_AGAIN)));
    foreign.Redo();
    expect(threadOf(comment)).toEqual(["Anna: Ja", "Ben: Ja", "Ben: Doch nicht"]);
  });

  it("counts only own steps on the same comment and of the same kind", () => {
    const Change = setup();
    const comment = { Data: question() };
    const foreign = new Change(comment, question(), question(ANNA));
    foreign.Merge(new Change({ Data: question(BEN) }, question(), question(BEN)));
    foreign.Merge(new Change(comment, question(), question(BEN_AGAIN), OTHER));
    foreign.Redo();
    expect(threadOf(comment)).toEqual(["Anna: Ja"]);
  });

  it("forgets the own steps once the change of someone else is in", () => {
    const Change = setup();
    const comment = { Data: question(BEN) };
    const own = new Change(comment, question(), question(BEN));
    const foreign = new Change(comment, question(), question(ANNA));
    foreign.Merge(own);
    foreign.Redo();
    own.Undo();
    foreign.Undo();
    expect(threadOf(comment)).toEqual([]);
  });

  // Zu zweit nennt die Engine beim Einspielen auch die eigenen Schritte, die schon zurückgenommen sind
  // (common/CollaborativeEditingBase.js private_CollectOwnChanges: bis Points.length - 1, nicht bis Index).
  it("does not bring back an own answer undone before the change of someone else arrives", () => {
    const Change = setup();
    const comment = { Data: question(BEN) };
    const own = new Change(comment, question(), question(BEN));
    own.Undo();
    const foreign = new Change(comment, question(), question(ANNA));
    expect(foreign.Merge(own)).toBe(true);
    foreign.Redo();
    expect(threadOf(comment)).toEqual(["Anna: Ja"]);
  });

  it("still counts an own answer that was undone and put back", () => {
    const Change = setup();
    const comment = { Data: question(BEN) };
    const own = new Change(comment, question(), question(BEN));
    own.Undo();
    own.Redo();
    const foreign = new Change(comment, question(), question(ANNA));
    foreign.Merge(own);
    foreign.Redo();
    expect(threadOf(comment)).toEqual(["Anna: Ja", "Ben: Ja"]);
  });

  it("leaves the comment an object of the engine, with its own methods", () => {
    const Change = setup();
    const before = question();
    const comment = { Data: before };
    new Change(comment, question(), question(ANNA)).Redo();
    expect(comment.Data).toBeInstanceOf(CommentData);
    expect(comment.Data.GetText()).toBe("Frage");
    expect(comment.Data.Copy).toBe(before.Copy);
  });
});

describe("mergePdfCommentChanges", () => {
  const setupPdf = () => {
    const Change = createChange();
    mergePdfCommentChanges({
      AscCommon: { CCommentData: CommentData },
      AscDFH: { historyitem_Pdf_Annot_Comment_Data: COMMENT, changesFactory: { [COMMENT]: Change } },
    } as never);
    return Change;
  };
  const annotationWith = (Data: CommentData | undefined) => ({
    Data,
    GetAscCommentData(): CommentData | undefined {
      return this.Data;
    },
    GetReplies: () => [],
  });

  // Dieselbe Person in zwei Fenstern: Die Kennung unterscheidet, was Person und Text nicht unterscheiden.
  it("recognises an answer by its ID", () => {
    const Change = setupPdf();
    const annotation = annotationWith(question(by("Anna", "Ja", "eins")));
    new Change(annotation, question(), question(by("Anna", "Ja", "zwei"))).Redo();
    expect(threadOf(annotation)).toEqual(["Anna: Ja", "Anna: Ja"]);
  });

  it("leaves the first and the last state of a comment on an annotation to the engine", () => {
    const Change = setupPdf();
    const annotation = annotationWith(question(BEN));
    const [added, changed] = [
      new Change(annotation, undefined, question(ANNA)),
      new Change(annotation, question(), question(BEN)),
    ];
    expect([added.Merge(changed), changed.Merge(added)]).toEqual([false, false]);
    added.Redo();
    expect(threadOf(annotation)).toEqual(["Anna: Ja"]);
    new Change(annotation, question(ANNA), undefined).Redo();
    expect(annotation.Data).toBeUndefined();
  });
});

describe("mergeCellCommentChanges", () => {
  const cellComment = (nId: string, ...texts: string[]) => ({
    nId,
    aReplies: texts.map((sText) => ({ sUserId: "", sText })),
  });
  const setupCell = (current: ReturnType<typeof cellComment>) => {
    const applied: string[][] = [];
    const g_oUndoRedoComment = {};
    const workbook = { bCollaborativeChanges: true, aCollaborativeActions: [] as object[][] };
    const prototype = {
      model: { workbook },
      findComment: () => current,
      isLockedComment: () => {},
      Undo: () => {},
      Redo: (_type: number, { to }: { to: ReturnType<typeof cellComment> }) =>
        applied.push(to.aReplies.map(({ sText }) => sText)),
    };
    mergeCellCommentChanges(
      {
        AscCH: { historyitem_Comment_Change: COMMENT },
        AscCommonExcel: { CCellCommentator: { prototype }, g_oUndoRedoComment },
      } as never,
      { asc_changeComment: () => {}, asc_addComment: () => {}, asc_removeComment: () => {} },
    );
    return { prototype, applied, workbook, g_oUndoRedoComment };
  };

  // Löschen zwei denselben und nehmen es beide zurück, käme er sonst zweimal; die Liste zeigt je Kennung einen, und
  // nach dem nächsten Löschen bliebe der andere in der Tabelle.
  it.each([
    ["Undo", 3],
    ["Redo", 2],
  ] as const)("does not bring back a comment that is there already (%s)", (method, type) => {
    const sheet: string[] = [];
    const bringBack = (_type: number, { nId }: { nId: string }) => void sheet.push(nId);
    const prototype = {
      model: { workbook: { bCollaborativeChanges: true, aCollaborativeActions: [] } },
      findComment: (id: string) => (sheet.includes(id) ? { nId: id } : null),
      isLockedComment: () => {},
      Undo: bringBack,
      Redo: bringBack,
    };
    const AscCH = {
      historyitem_Comment_Add: 2,
      historyitem_Comment_Remove: 3,
      historyitem_Comment_Change: COMMENT,
    };
    mergeCellCommentChanges(
      { AscCH, AscCommonExcel: { CCellCommentator: { prototype }, g_oUndoRedoComment: {} } } as never,
      { asc_changeComment: () => {}, asc_addComment: () => {}, asc_removeComment: () => {} },
    );
    for (const nId of ["a", "a", "b"]) prototype[method](type, { nId });
    expect(sheet).toEqual(["a", "b"]);
  });

  it("counts only own steps on the same comment and of the same kind", () => {
    const { prototype, applied, workbook, g_oUndoRedoComment } = setupCell(cellComment("a"));
    const step = (nId: string) => ({ from: cellComment(nId), to: cellComment(nId, "eigene") });
    workbook.aCollaborativeActions = [
      [{ Class: g_oUndoRedoComment, Type: COMMENT, Data: step("b") }],
      [{ Class: g_oUndoRedoComment, Type: OTHER, Data: step("a") }],
      [{ Class: {}, Type: COMMENT, Data: step("a") }],
    ];
    prototype.Redo(COMMENT, { from: cellComment("a"), to: cellComment("a", "fremde") } as never);
    expect(applied).toEqual([["fremde"]]);
  });

  it("leaves the change itself as it was, for the next undo", () => {
    const { prototype } = setupCell(cellComment("a", "andere"));
    const change = { from: cellComment("a"), to: cellComment("a", "neu") };
    prototype.Redo(COMMENT, change as never);
    expect(change.to).toEqual(cellComment("a", "neu"));
  });
});
