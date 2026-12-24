import { describe, expect, it } from "vitest";
import { commentsOfDocument, undoBehindField } from "../src/pdf-history";
import { fakeCommentData } from "./fake-engine";

const DOCUMENT = { of: "document" };
const FIELD = { of: "field" };

/** Eine Engine mit offenem Feld; `calls` hält fest, in welchem Verlauf sie jeden Aufruf bekommt. */
const withOpenField = () => {
  const calls: Array<[name: string, history: object]> = [];
  const win = { AscCommon: { History: FIELD as object } };
  const record =
    (name: string, fails = false) =>
    () => {
      calls.push([name, win.AscCommon.History]);
      if (fails) throw new Error("engine");
      return "1_1";
    };
  const engine = {
    getPDFDoc: () => ({ History: DOCUMENT }),
    asc_addComment: record("add"),
    asc_changeComment: record("change"),
    asc_removeComment: record("remove", true),
    asc_selectComment: record("select"),
  };
  return { calls, win, api: commentsOfDocument(win as never, engine as never) };
};

describe("commentsOfDocument", () => {
  it("changes and removes a comment in the document's history, then goes on in the field's", () => {
    const { calls, win, api } = withOpenField();
    api.asc_changeComment("1_1", fakeCommentData());
    expect(win.AscCommon.History).toBe(FIELD);
    expect(() => api.asc_removeComment("1_1")).toThrow("engine");
    expect(win.AscCommon.History).toBe(FIELD);
    expect(calls).toEqual([
      ["change", DOCUMENT],
      ["remove", DOCUMENT],
    ]);
  });

  it("leaves adding to the engine, which changes the history itself, and selecting", () => {
    const { calls, api } = withOpenField();
    expect(api.asc_addComment(fakeCommentData())).toBe("1_1");
    api.asc_selectComment("1_1");
    expect(calls).toEqual([
      ["add", FIELD],
      ["select", FIELD],
    ]);
  });
});

describe("undoBehindField", () => {
  /** Welchen Verlauf „Rückgängig“ in der Engine vorfindet, mit offenem Feld und schon Gesendetem. */
  const undoWith = ({ typed, sent }: { typed: boolean; sent: boolean }) => {
    const history = { Can_Undo: () => false };
    const field = { Can_Undo: () => typed };
    const win = { AscCommon: { History: field } };
    const found: object[] = [];
    const doc = {
      History: history,
      LocalHistory: field,
      CollaborativeEditing: { CanUndo: () => sent },
      SetGlobalHistory: () => {
        win.AscCommon.History = history;
      },
      DoUndo: () => {
        found.push(win.AscCommon.History);
      },
    };
    undoBehindField(win as never, doc as never);
    doc.DoUndo();
    return found[0] === history ? "document" : "field";
  };

  it("takes back what was typed into the open field first, then what was sent before", () => {
    expect(undoWith({ typed: true, sent: true })).toBe("field");
    expect(undoWith({ typed: false, sent: true })).toBe("document");
  });

  it("stays in the field when nothing else can be taken back", () => {
    expect(undoWith({ typed: false, sent: false })).toBe("field");
  });
});
