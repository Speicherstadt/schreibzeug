import { describe, expect, it } from "vitest";
import { commentsOfDocument, recordOnlyOwnSteps, undoBehindField } from "../src/pdf-history";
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
  type Situation = { typed?: boolean; unsent?: boolean; sent?: boolean; waiting?: boolean; alone?: boolean };

  /** Was vor dem „Rückgängig“ der Engine geschieht, solange ein Formular- oder Textfeld offen ist. */
  const undoIn = (field: "form" | "text box", situation: Situation) => {
    const { typed = false, unsent = false, sent = true, waiting = false, alone = false } = situation;
    const steps: string[] = [];
    const LocalHistory = { Can_Undo: () => typed };
    const form = { SetNeedCommit: (value: boolean) => steps.push(`commit ${value}`) };
    const doc = {
      History: { Can_Undo: () => unsent },
      LocalHistory,
      activeForm: field === "form" ? form : null,
      CollaborativeEditing: {
        CanUndo: () => sent,
        Get_GlobalLock: () => waiting,
        Is_SingleUser: () => alone,
      },
      SetGlobalHistory: () => steps.push("switch"),
      BlurActiveObject: () => steps.push("leave"),
      DoUndo: () => {
        steps.push("undo");
      },
    };
    undoBehindField({ AscCommon: { History: LocalHistory } } as never, doc as never);
    doc.DoUndo();
    return steps;
  };

  it("leaves a form field, without taking over its text, to take back what was sent before", () => {
    expect(undoIn("form", {})).toEqual(["commit false", "leave", "undo"]);
  });

  it("goes on in the document's history from an open text box", () => {
    expect(undoIn("text box", {})).toEqual(["switch", "undo"]);
  });

  it("leaves everything else to the engine", () => {
    for (const situation of [
      { typed: true },
      { unsent: true },
      { sent: false },
      { waiting: true },
      { alone: true },
    ])
      expect(undoIn("form", situation)).toEqual(["undo"]);
  });
});

describe("recordOnlyOwnSteps", () => {
  it("keeps the changes of others out of the field's history while it applies them", () => {
    const steps: string[] = [];
    const doc = {
      LocalHistory: { TurnOff: () => steps.push("off"), TurnOn: () => steps.push("on") },
      CollaborativeEditing: {
        Apply_Changes: (done: () => void) => {
          done();
          throw new Error("engine");
        },
      },
    };
    recordOnlyOwnSteps(doc as never);
    expect(() => doc.CollaborativeEditing.Apply_Changes(() => steps.push("applied"))).toThrow("engine");
    expect(steps).toEqual(["off", "applied", "on"]);
  });
});
