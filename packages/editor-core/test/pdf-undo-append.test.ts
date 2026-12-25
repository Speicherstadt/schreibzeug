import { describe, expect, it } from "vitest";
import { undoOwnAppend } from "../src/pdf-undo-append";

const [START, PART, END, PAGES, NOTE] = [1, 2, 3, 4, 5];
const TYPES = {
  historyitem_Pdf_Document_Start_Merge_Pages: START,
  historyitem_Pdf_Document_Part_Merge_Pages: PART,
  historyitem_Pdf_Document_End_Merge_Pages: END,
  historyitem_PDF_Document_PagesContent: PAGES,
};
const [FREE, MINE] = [1, 2];

const appendOf = (MergeName: string) => [
  { Type: START },
  { Type: PART },
  { Type: END, MergeName },
  { Type: PAGES, Items: [{}] },
];

/** Der letzte eigene Schritt ist `step`; `files` sind alle angehängten Dateien in ihrer Reihenfolge. */
const engine = (
  step: { Type: number; Items?: unknown[] }[],
  files: string[],
  { isRefused = false, isDeleted = false, hasOwnSteps = false } = {},
) => {
  const calls: string[] = [];
  const lock = { type: FREE };
  const sent = {
    Changes: [{ Type: NOTE }, ...step, { Type: NOTE }],
    OwnRanges: [{ Position: 1, Length: step.length }],
    GetReverseOwnChanges: () => {
      sent.OwnRanges.pop();
      return step.filter(({ Type }) => !(isDeleted && Type === PAGES)).reverse();
    },
  };
  const doc = {
    Api: { CoAuthoringApi: {} },
    History: { Can_Undo: () => hasOwnSteps },
    LocalHistory: { Can_Undo: () => false },
    mergedPagesData: files.map((mergeName) => ({ mergeName })),
    locks: {
      merge: {
        GetId: () => "12",
        Lock: {
          Check: () => {},
          Get_Type: () => lock.type,
          Set_Type: (type: number) => {
            lock.type = type;
          },
        },
      },
    },
    CollaborativeEditing: {
      CoHistory: sent,
      Is_SingleUser: () => false,
      Get_GlobalLock: () => false,
      OnStart_CheckLock: () => calls.push("ask"),
      OnEnd_CheckLock: (_fast: false, answer: (isRefused: boolean) => void) => {
        if (!isRefused) lock.type = MINE;
        answer(isRefused);
      },
    },
    DoUndo: () => calls.push("undo"),
  };
  undoOwnAppend(TYPES, doc as never);
  return {
    calls,
    lock,
    undo: () => {
      doc.DoUndo();
      return sent.GetReverseOwnChanges().map(({ Type }) => Type);
    },
  };
};

describe("undoOwnAppend", () => {
  it("takes the file out too when it is the last one, and gives the lock back", () => {
    const { calls, lock, undo } = engine(appendOf("Merged_1"), ["Merged_0", "Merged_1"]);
    expect(undo()).toEqual([PAGES, END, PART, START]);
    expect(calls).toEqual(["ask", "undo"]);
    expect(lock.type).toBe(FREE);
  });

  it("takes out only the pages when someone has appended after it", () => {
    const { undo } = engine(appendOf("Merged_0"), ["Merged_0", "Merged_1"]);
    expect(undo()).toEqual([PAGES]);
  });

  it("takes out only the pages when the engine gave a later file the same name", () => {
    const { undo } = engine(appendOf("Merged_1"), ["Merged_1", "Merged_1"]);
    expect(undo()).toEqual([PAGES]);
  });

  it("takes out only the pages while someone else is appending", () => {
    const { calls, undo } = engine(appendOf("Merged_0"), ["Merged_0"], { isRefused: true });
    expect(undo()).toEqual([PAGES]);
    expect(calls).toEqual(["ask", "undo"]);
  });

  it("keeps the file when someone has deleted a page of it, who can still bring it back", () => {
    const { undo } = engine(appendOf("Merged_0"), ["Merged_0"], { isDeleted: true });
    expect(undo()).toEqual([]);
  });

  it("takes out several files appended in one step", () => {
    const step = [...appendOf("Merged_1"), ...appendOf("Merged_2")];
    expect(engine(step, ["Merged_0", "Merged_1", "Merged_2"]).undo()).toContain(END);
    expect(engine(step, ["Merged_1", "Merged_2", "Merged_3"]).undo()).toEqual([PAGES, PAGES]);
  });

  it("leaves every other step to the engine", () => {
    const { calls, undo } = engine([{ Type: NOTE }], ["Merged_0"]);
    expect(undo()).toEqual([NOTE]);
    expect(calls).toEqual(["undo"]);
  });

  it("does not ask when the step is not sent yet", () => {
    const { calls, undo } = engine(appendOf("Merged_0"), ["Merged_0"], { hasOwnSteps: true });
    undo();
    expect(calls).toEqual(["undo"]);
  });
});
