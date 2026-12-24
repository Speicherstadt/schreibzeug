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
  type Situation = {
    typed?: boolean;
    unsent?: boolean;
    sent?: boolean;
    waiting?: boolean;
    alone?: boolean;
    /** In welchen Verlauf die Engine gerade schreibt; der des Dokuments kommt auch bei offenem Feld vor. */
    writesInto?: "field" | "document";
    needsCommit?: boolean;
    shown?: string | undefined;
    value?: string | undefined;
  };
  const REMOVE_COMMENT = 1;

  /** Eine Engine mit offenem Formular- oder Textfeld; `steps` hält fest, was sie nacheinander tut. */
  const engineIn = (field: "form" | "text box", situation: Situation = {}) => {
    const { typed = false, unsent = false, sent = true, waiting = false, alone = false } = situation;
    const { writesInto = "field", needsCommit = false, value } = situation;
    const shown = "shown" in situation ? situation.shown : "";
    const steps: string[] = [];
    const LocalHistory = { Can_Undo: () => typed };
    const History = { Can_Undo: () => unsent, Clear_Redo: () => steps.push("forget redo") };
    const win = {
      AscCommon: { History: (writesInto === "field" ? LocalHistory : History) as object },
      AscDFH: { historydescription_Pdf_RemoveComment: REMOVE_COMMENT },
    };
    const form = {
      SetNeedCommit: (value: boolean) => steps.push(`commit ${value}`),
      IsNeedCommit: () => needsCommit,
      GetValue: () => shown,
      GetParentValue: () => value,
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

  it("leaves a form field, without taking over its text, to take back what was sent before", () => {
    expect(undoIn("form")).toEqual(["commit false", "leave", "undo"]);
  });

  it("leaves it also when the engine already writes into the document's history", () => {
    expect(undoIn("form", { writesInto: "document" })).toEqual(["commit false", "leave", "undo in document"]);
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
      { needsCommit: true, shown: "n", value: "" },
      { needsCommit: true, shown: "n" },
    ])
      expect(undoIn("form", situation)).toEqual(["undo"]);
  });

  it("closes a field that shows its value, or whose value the engine does not name", () => {
    for (const situation of [
      { needsCommit: true, shown: "Anna", value: "Anna" },
      { needsCommit: true, shown: "" },
      { needsCommit: true, shown: undefined, value: "Kiel" },
      { needsCommit: false, shown: "1.234,00", value: "1234" },
      // So liest die Engine Umbrüche und Tabulatoren aus dem Feld (word/Editor/Paragraph.js GetText).
      { needsCommit: true, shown: "Zeile 1\rZeile 2", value: "Zeile 1\nZeile 2" },
      { needsCommit: true, shown: "Zeile 1\r\rZeile 2", value: "Zeile 1\r\nZeile 2" },
      { needsCommit: true, shown: "Ort Datum", value: "Ort\tDatum" },
    ])
      expect(undoIn("form", situation)).toEqual(["commit false", "leave", "undo"]);
  });

  it("goes on after a click on a button, which has no value", () => {
    const { doc, steps } = engineIn("form", { writesInto: "document" });
    Object.assign(doc.activeForm as object, { GetValue: undefined });
    doc.DoUndo();
    expect(steps.at(-1)).toBe("undo in document");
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
