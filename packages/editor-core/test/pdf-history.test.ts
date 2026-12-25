import { describe, expect, it } from "vitest";
import {
  commentsOfDocument,
  forgetUndoneSteps,
  joinInDocumentHistory,
  recordOnlyOwnSteps,
  recordPageSteps,
  undoBehindField,
} from "../src/pdf-history";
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
  type Situation = {
    typed?: boolean;
    unsent?: boolean;
    sent?: boolean;
    waiting?: boolean;
    alone?: boolean;
    /** In welchen Verlauf die Engine gerade schreibt; der des Dokuments kommt auch bei offenem Feld vor. */
    writesInto?: "field" | "document";
    needsCommit?: boolean;
  };
  const REMOVE_COMMENT = 1;

  /** Eine Engine mit offenem Formular- oder Textfeld; `steps` hält fest, was sie nacheinander tut. */
  const engineIn = (field: "form" | "text box", situation: Situation = {}) => {
    const { typed = false, unsent = false, sent = true, waiting = false, alone = false } = situation;
    const { writesInto = "field", needsCommit = false } = situation;
    const steps: string[] = [];
    const LocalHistory = { Can_Undo: () => typed };
    const History = { Can_Undo: () => unsent, Clear_Redo: () => steps.push("forget redo") };
    const win = {
      AscCommon: { History: (writesInto === "field" ? LocalHistory : History) as object },
      AscDFH: { historydescription_Pdf_RemoveComment: REMOVE_COMMENT },
    };
    const form = {
      IsNeedCommit: () => needsCommit,
      UndoNotAppliedChanges: () => steps.push("show its value"),
    };
    const last = { action: 0 };
    const doc = {
      History,
      LocalHistory,
      activeForm: field === "form" ? form : null,
      CollaborativeEditing: {
        CanUndo: () => sent,
        Get_GlobalLock: () => waiting,
        Is_SingleUser: () => alone,
      },
      SetGlobalHistory: () => steps.push("switch"),
      BlurActiveObject: () => steps.push("leave"),
      GetActionDescription: () => last.action,
      DoUndo: () => {
        steps.push(win.AscCommon.History === History ? "undo in document" : "undo");
      },
      Document_Undo: () => doc.DoUndo(),
    };
    undoBehindField(win as never, doc as never);
    return { doc, win, steps, last, LocalHistory };
  };

  /** Was vor dem „Rückgängig“ der Engine geschieht. */
  const undoIn = (field: "form" | "text box", situation?: Situation) => {
    const { doc, steps } = engineIn(field, situation);
    doc.DoUndo();
    return steps;
  };

  it("leaves a form field to take back what was sent before", () => {
    expect(undoIn("form")).toEqual(["leave", "undo"]);
  });

  it("shows the field's value first when something was typed, so that leaving takes over nothing", () => {
    expect(undoIn("form", { needsCommit: true })).toEqual(["show its value", "leave", "undo"]);
  });

  it("leaves it also when the engine already writes into the document's history", () => {
    expect(undoIn("form", { writesInto: "document" })).toEqual(["leave", "undo in document"]);
  });

  it("goes on in the document's history from an open text box", () => {
    expect(undoIn("text box")).toEqual(["switch", "undo"]);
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

  it("takes back a deletion the relay refused, not what was typed", () => {
    const { doc, win, steps, last, LocalHistory } = engineIn("form", { typed: true, unsent: true });
    last.action = REMOVE_COMMENT;
    doc.Document_Undo();
    expect(steps).toEqual(["undo in document", "forget redo"]);
    expect(win.AscCommon.History).toBe(LocalHistory);
  });

  it("takes back anything else the relay refused where it was written", () => {
    const { doc, steps } = engineIn("form", { typed: true, unsent: true });
    doc.Document_Undo();
    expect(steps).toEqual(["undo"]);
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

describe("forgetUndoneSteps", () => {
  const applying = (others: boolean) => {
    const steps: string[] = [];
    const doc = {
      History: { Clear_Redo: () => steps.push("forget redo") },
      Document_UpdateUndoRedoState: () => steps.push("tell"),
      CollaborativeEditing: {
        Have_OtherChanges: () => others,
        Apply_Changes: (done: () => void) => {
          steps.push("apply");
          done();
        },
      },
    };
    forgetUndoneSteps(doc as never);
    doc.CollaborativeEditing.Apply_Changes(() => steps.push("done"));
    return steps;
  };

  it("forgets what was undone before it applies the changes of others", () => {
    expect(applying(true)).toEqual(["forget redo", "tell", "apply", "done"]);
  });

  it("keeps it for redo as long as nothing comes from others", () => {
    expect(applying(false)).toEqual(["apply", "done"]);
  });
});

describe("joinInDocumentHistory", () => {
  it("looks for what was undone in the document's history, then goes on in the field's", () => {
    const win = { AscCommon: { History: FIELD as object } };
    const calls: unknown[] = [];
    const api = {
      getPDFDoc: () => ({ History: DOCUMENT }),
      _unlockDocument: (isWaiting?: boolean) => void calls.push([isWaiting, win.AscCommon.History]),
    };
    joinInDocumentHistory(win as never, api as never);
    api._unlockDocument(true);
    expect(calls).toEqual([[true, DOCUMENT]]);
    expect(win.AscCommon.History).toBe(FIELD);
  });
});

describe("recordPageSteps", () => {
  const PAGES = { AddPage: 1, RemovePage: 2, MovePage: 3, RotatePage: 4 };
  /** Führt eine Aktion bei offenem Feld aus; `steps` hält fest, was die Engine tut und in welchem Verlauf. */
  const acting = (description: number, isWaiting = false) => {
    const win = {
      AscCommon: { History: FIELD as object },
      AscDFH: Object.fromEntries(
        Object.entries(PAGES).map(([name, value]) => [`historydescription_Pdf_${name}`, value]),
      ),
    };
    const steps: unknown[] = [];
    const doc = {
      History: DOCUMENT,
      CollaborativeEditing: { Get_GlobalLock: () => isWaiting },
      BlurActiveObject: () => {
        steps.push("leave");
        win.AscCommon.History = DOCUMENT;
      },
      DoAction: (_action: () => void, _description: number, _self: unknown, lock?: number[]) => {
        steps.push([win.AscCommon.History, lock]);
      },
    };
    recordPageSteps(win as never, doc as never);
    doc.DoAction(() => {}, description, null, [0]);
    return { steps, history: win.AscCommon.History };
  };

  it.each([PAGES.AddPage, PAGES.RemovePage, PAGES.MovePage])(
    "leaves the field before pages come, go or move (%i)",
    (description) => {
      expect(acting(description).steps).toEqual(["leave", [DOCUMENT, [0]]]);
    },
  );

  it("turns pages in the document's history and leaves the field open", () => {
    expect(acting(PAGES.RotatePage)).toEqual({ steps: [[DOCUMENT, [0]]], history: FIELD });
  });

  it("does not leave the field while the engine refuses everything", () => {
    expect(acting(PAGES.RemovePage, true).steps).toEqual([[FIELD, [0]]]);
  });

  it("leaves every other action alone", () => {
    expect(acting(5)).toEqual({ steps: [[FIELD, [0]]], history: FIELD });
  });
});
