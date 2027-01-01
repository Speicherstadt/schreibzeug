import { describe, expect, it, vi } from "vitest";
import { mergeCellCommentChanges, mergeCommentChanges } from "../src/comment-changes";
import { mergePdfCommentChanges } from "../src/pdf-comment-changes";

type Entry = { user: string; text: string; time?: string; id?: string };
type Data = ReturnType<typeof question>;

const entry = ({ user, text, time = "", id = "" }: Entry) => ({
  m_sUserId: user,
  m_sText: text,
  m_sTime: "",
  m_sOOTime: time,
  m_sUserData: id,
});
/** Die Frage mit diesen Antworten, wie word/Editor/Comments.js `CCommentData`. */
const question = (replies: Entry[] = [], solved = false) => ({
  ...entry({ user: "anna", text: "Frage", id: "frage" }),
  m_bSolved: solved,
  m_aReplies: replies.map(entry),
});
const textsOf = (data: Data | undefined) => data?.m_aReplies.map((reply) => reply.m_sText);

const ANNA = { user: "anna", text: "Von Anna", time: "1", id: "a" };
const BEN = { user: "ben", text: "Von Ben", time: "2", id: "b" };

const COMMENT = 1;
const OTHER = 2;
const PDF_COMMENT = 3;

/** common/HistoryCommon.js `CChangesBaseProperty`, mit einem Kommentar, der seinen Stand in `Data` hält. */
const createChange = () =>
  class Change {
    constructor(
      readonly Type: number,
      readonly Class: { Data: Data | undefined },
      public Old: Data | undefined,
      public New: Data | undefined,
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

const lockWindow = () => ({ CLock: { prototype: { Check: vi.fn() } } });
const changeApi = () => ({ asc_changeComment: vi.fn() });

const setup = () => {
  const Change = createChange();
  const AscCommon = lockWindow();
  const api = changeApi();
  mergeCommentChanges(
    {
      AscCommon,
      AscDFH: { historyitem_Comment_Change: COMMENT, changesFactory: { [COMMENT]: Change } },
    } as never,
    api,
  );
  return { Change, AscCommon, api };
};

describe("mergeCommentChanges", () => {
  it("takes back only the own answer and keeps the later one", () => {
    const { Change } = setup();
    const comment = { Data: question([ANNA, BEN]) };
    new Change(COMMENT, comment, question(), question([ANNA])).Undo();
    expect(textsOf(comment.Data)).toEqual(["Von Ben"]);
  });

  // Wie viele Antworten eine Änderung bringt, bestimmt, wer sie schickt. Verglich man jede mit allen davor, stand
  // die Seite der anderen hier viele Sekunden; die Grenze liegt weit weg von beiden Zeiten.
  it("takes in a comment with very many answers without freezing the page", () => {
    const { Change } = setup();
    const answers = Array.from({ length: 40_000 }, (_, index) => ({ user: "ben", text: `Antwort ${index}` }));
    const comment = { Data: question(answers) };
    const change = new Change(COMMENT, comment, question(answers), question([...answers, ANNA]));
    const start = performance.now();
    change.Redo();
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(comment.Data.m_aReplies).toHaveLength(40_001);
  });

  // Anna hat schon gesendet, Ben noch nicht: Am Relay steht Annas Antwort vor Bens.
  it("puts an answer in the order of the relay, not of the clocks", () => {
    const { Change } = setup();
    const [early, late] = [
      { ...ANNA, time: "900" },
      { ...BEN, time: "100" },
    ];
    const atAnna = { Data: question([early]) };
    new Change(COMMENT, atAnna, question(), question([late])).Redo();
    const atBen = { Data: question([late]) };
    const foreign = new Change(COMMENT, atBen, question(), question([early]));
    foreign.Merge(new Change(COMMENT, atBen, question(), question([late])));
    foreign.Redo();
    expect([atAnna, atBen].map(({ Data }) => textsOf(Data))).toEqual([
      ["Von Anna", "Von Ben"],
      ["Von Anna", "Von Ben"],
    ]);
  });

  it("lets an own change not sent yet have the last word on what both changed", () => {
    const { Change } = setup();
    const comment = { Data: question([], true) };
    const [resolve, reopen] = [
      new Change(COMMENT, comment, question(), question([], true)),
      new Change(COMMENT, comment, question([], true), question()),
    ];
    for (const foreign of [resolve, reopen]) {
      foreign.Merge(new Change(COMMENT, comment, question(), question([], true)));
      foreign.Redo();
    }
    expect(comment.Data.m_bSolved).toBe(true);
  });

  // Eine geöffnete Datei hat andere Zeiten, als comments.ts beim ersten Ändern schreibt.
  it("recognises an answer whose time was written anew", () => {
    const { Change } = setup();
    const old = { user: "cem", text: "Alt", time: "" };
    const comment = { Data: question([old, BEN]) };
    new Change(COMMENT, comment, question([old]), question([{ ...old, time: "0" }, ANNA])).Redo();
    expect(textsOf(comment.Data)).toEqual(["Alt", "Von Ben", "Von Anna"]);
  });

  it("takes back one of two answers with the same words", () => {
    const { Change } = setup();
    const yes = { user: "anna", text: "Ja" };
    const comment = { Data: question([yes, yes, BEN]) };
    new Change(COMMENT, comment, question([yes]), question([yes, yes])).Undo();
    expect(textsOf(comment.Data)).toEqual(["Ja", "Von Ben"]);
  });

  it("changes only what the change changed besides the answers", () => {
    const { Change } = setup();
    const comment = { Data: question([BEN]) };
    new Change(COMMENT, comment, question(), question([], true)).Redo();
    expect(comment.Data.m_bSolved).toBe(true);
    new Change(COMMENT, comment, question(), question([ANNA])).Undo();
    expect(comment.Data.m_bSolved).toBe(true);
    expect(textsOf(comment.Data)).toEqual(["Von Ben"]);
  });

  it("leaves the change itself as it was, for the next undo", () => {
    const { Change } = setup();
    const [before, after] = [question(), question([ANNA])];
    const change = new Change(COMMENT, { Data: question([ANNA, BEN]) }, before, after);
    change.Undo();
    change.Redo();
    expect([change.Old, change.New]).toEqual([before, after]);
  });

  it("lets the change of someone else count beside an own one not sent yet", () => {
    const { Change } = setup();
    const comment = { Data: question([ANNA]) };
    const [own, foreign] = [ANNA, BEN].map(
      (reply) => new Change(COMMENT, comment, question(), question([reply])),
    ) as [InstanceType<typeof Change>, InstanceType<typeof Change>];
    expect(foreign.Merge(own)).toBe(true);
    // Im PDF ist ein Löschen eine Änderung ohne neuen Stand: Danach zählt keine Antwort mehr.
    const removal = new Change(COMMENT, comment, question(), undefined);
    expect(foreign.Merge(removal)).toBe(false);
    expect(removal.Merge(own)).toBe(true);
  });

  // Die Präsentation benutzt dieselbe Klasse für andere Eigenschaften.
  it("leaves changes of another kind to the engine", () => {
    const { Change } = setup();
    const comment = { Data: question([BEN]) };
    const change = new Change(OTHER, comment, question(), question([ANNA]));
    change.Redo();
    expect(textsOf(comment.Data)).toEqual(["Von Anna"]);
    expect(change.Merge(change)).toBe(false);
  });

  it("asks for no lock while it changes a comment, but afterwards again", () => {
    const Change = createChange();
    const AscCommon = lockWindow();
    const { Check } = AscCommon.CLock.prototype;
    const api = { asc_changeComment: () => AscCommon.CLock.prototype.Check() };
    const AscDFH = { historyitem_Comment_Change: COMMENT, changesFactory: { [COMMENT]: Change } };
    mergeCommentChanges({ AscCommon, AscDFH } as never, api);
    api.asc_changeComment();
    expect(Check).not.toHaveBeenCalled();
    AscCommon.CLock.prototype.Check();
    expect(Check).toHaveBeenCalledOnce();
  });
});

describe("mergePdfCommentChanges", () => {
  class CCommentData {
    Read_FromAscCommentData(data: object) {
      Object.assign(this, data);
    }
  }
  /** Eine Anmerkung mit Antworten; die Engine hängt neue hinten an. */
  const annotationWith = (ids: string[], data: Data | undefined) => {
    const replies = ids.map((Id) => ({ Id }));
    return {
      Data: data,
      GetReplies: () => replies,
      IsComment: () => false,
      GetAscCommentData: () => data,
    };
  };
  const setupPdf = () => {
    const Change = createChange();
    mergePdfCommentChanges({
      AscCommon: { CCommentData },
      AscDFH: {
        historyitem_Pdf_Annot_Comment_Data: PDF_COMMENT,
        changesFactory: { [PDF_COMMENT]: Change },
      },
    } as never);
    return Change;
  };

  it("puts the answers in order, the comment of a text box first", () => {
    const Change = setupPdf();
    const annotation = annotationWith(["frage", "b", "a"], question([BEN]));
    const foreign = new Change(PDF_COMMENT, annotation, question(), question([ANNA]));
    foreign.Merge(new Change(PDF_COMMENT, annotation, question(), question([BEN])));
    foreign.Redo();
    expect(textsOf(annotation.Data)).toEqual(["Von Anna", "Von Ben"]);
    expect(annotation.GetReplies().map(({ Id }) => Id)).toEqual(["frage", "a", "b"]);
  });

  it("puts very many answers in order without freezing the page", () => {
    const Change = setupPdf();
    const answers = Array.from({ length: 40_000 }, (_, index) => ({
      user: "ben",
      text: "x",
      id: `b${index}`,
    }));
    const ids = answers.map(({ id }) => id);
    const annotation = annotationWith(["a", ...ids], question([ANNA, ...answers]));
    const start = performance.now();
    new Change(PDF_COMMENT, annotation, question(answers), question([...answers, ANNA])).Redo();
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(annotation.GetReplies().slice(0, 2)).toEqual([{ Id: "a" }, { Id: "b0" }]);
  });

  it("does not bring back a comment that is gone", () => {
    const Change = setupPdf();
    const annotation = annotationWith([], undefined);
    new Change(PDF_COMMENT, annotation, question(), question([BEN])).Redo();
    expect(annotation.Data).toBeUndefined();
  });
});

describe("mergeCellCommentChanges", () => {
  const CHANGE = 4;
  /** cell/model/CellComment.js `asc_CCommentData`. */
  const cellComment = (texts: string[]) => ({
    nId: "sheet1_1",
    aReplies: texts.map((sText) => ({ sUserId: sText, sText })),
  });
  const setupCell = (texts: string[] | null) => {
    const applied: unknown[] = [];
    const asked = vi.fn();
    const g_oUndoRedoComment = {};
    const workbook = { bCollaborativeChanges: false, aCollaborativeActions: [] as object[][] };
    const prototype = {
      model: { workbook },
      findComment: () => texts && cellComment(texts),
      isLockedComment: asked,
      Undo: (_type: number, { from }: { from: ReturnType<typeof cellComment> }) =>
        applied.push(from.aReplies.map(({ sText }) => sText)),
      Redo: (_type: number, { to }: { to: ReturnType<typeof cellComment> }) =>
        applied.push(to.aReplies.map(({ sText }) => sText)),
    };
    const answers: boolean[] = [];
    const api = {
      asc_changeComment: () => prototype.isLockedComment({}, (isGranted: boolean) => answers.push(isGranted)),
      asc_addComment: () => prototype.isLockedComment({}, (isGranted: boolean) => answers.push(isGranted)),
      asc_removeComment: () => prototype.isLockedComment({}, (isGranted: boolean) => answers.push(isGranted)),
    };
    mergeCellCommentChanges(
      {
        AscCH: { historyitem_Comment_Change: CHANGE },
        AscCommonExcel: { CCellCommentator: { prototype }, g_oUndoRedoComment },
      } as never,
      api,
    );
    /** Eine eigene Änderung, die noch nicht gesendet ist (cell/model/Workbook.js aCollaborativeActions). */
    const record = (from: string[], to: string[]) => {
      const Data = { from: cellComment(from), to: cellComment(to) };
      workbook.aCollaborativeActions.push([{ Class: g_oUndoRedoComment, Type: CHANGE, Data }]);
    };
    return { prototype, applied, asked, answers, api, workbook, record };
  };

  it.each(["asc_addComment", "asc_removeComment"] as const)("does not wait for a lock in %s", (command) => {
    const { prototype, asked, answers, api } = setupCell([]);
    api[command]();
    expect(answers).toEqual([true]);
    expect(asked).not.toHaveBeenCalled();
    expect(prototype.isLockedComment).toBe(asked);
  });

  it("takes back and adds only the answer of the change", () => {
    const { prototype, applied } = setupCell(["a", "b"]);
    prototype.Undo(CHANGE, { from: cellComment([]), to: cellComment(["a"]) } as never);
    prototype.Redo(CHANGE, { from: cellComment(["a", "b"]), to: cellComment(["a", "b", "c"]) } as never);
    expect(applied).toEqual([["b"], ["a", "b", "c"]]);
  });

  it("puts an answer of someone else before an own one not sent yet", () => {
    const { prototype, applied, workbook, record } = setupCell(["gesendet", "eigene"]);
    record(["gesendet"], ["gesendet", "eigene"]);
    const foreign = { from: cellComment([]), to: cellComment(["fremde"]) } as never;
    workbook.bCollaborativeChanges = true;
    prototype.Redo(CHANGE, foreign);
    workbook.bCollaborativeChanges = false;
    prototype.Redo(CHANGE, foreign);
    expect(applied).toEqual([
      ["gesendet", "fremde", "eigene"],
      ["gesendet", "eigene", "fremde"],
    ]);
  });

  it("leaves other steps and a comment that is gone to the engine", () => {
    const other = setupCell(["b"]);
    other.prototype.Redo(CHANGE + 1, { from: cellComment([]), to: cellComment(["a"]) } as never);
    const gone = setupCell(null);
    gone.prototype.Redo(CHANGE, { from: cellComment([]), to: cellComment(["a"]) } as never);
    expect([...other.applied, ...gone.applied]).toEqual([["a"], ["a"]]);
  });

  it("changes a comment without asking for its lock", () => {
    const { api, asked, answers } = setupCell(["a"]);
    api.asc_changeComment();
    expect(asked).not.toHaveBeenCalled();
    expect(answers).toEqual([true]);
  });
});
