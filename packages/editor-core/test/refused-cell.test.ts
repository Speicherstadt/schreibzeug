import { describe, expect, it } from "vitest";
import { type EditedWorkbook, type SheetHistory, takeBackRefusedCells } from "../src/refused-cell";

type Step = SheetHistory["Points"][number] & { value: string };
type Answer = { lock?: unknown; error?: string };

const REFUSED = { error: "Already locked by anna1" };
const TIMED_OUT = { error: "Timed out" };

/**
 * Eine Tabelle zu zweit: Jede Zelle fragt nach ihrer Sperre und öffnet sich sofort, auch wenn frühere
 * Antworten noch ausstehen (cell/model/CollaborativeEditing.js: `Set_GlobalLock` tut dort nichts).
 */
const start = () => {
  const place = { sheet: "Blatt 1", range: "A1" };
  const steps = { undone: [] as string[], redone: [] as string[], shown: 0 };
  const stepOf = (value: string): Step => ({
    value,
    SelectRange: `vor ${value}`,
    SelectRangeRedo: `nach ${value}`,
    UndoSheetId: "Blatt 1",
    RedoSheetId: null,
    SelectionState: null,
  });
  /** Undo und Redo setzen die Auswahl auf die des Schritts (cell/model/History.js `UndoRedoEnd`). */
  const history: SheetHistory & { Points: Step[]; Index: number } = {
    Points: [stepOf("alt")],
    Index: 0,
    LastState: null,
    workbook: {
      getActiveWs: () => ({ getId: () => place.sheet, getSelection: () => ({ getLast: () => place.range }) }),
    },
    Create_NewPoint: () => {
      history.Points.splice(history.Index + 1, Number.POSITIVE_INFINITY, stepOf(place.range));
      history.Index += 1;
      return true;
    },
    Undo: () => {
      const step = history.Points[history.Index] as Step;
      steps.undone.push(step.value);
      place.range = step.SelectRange as string;
      place.sheet = step.UndoSheetId as string;
      history.Index -= 1;
    },
    Redo: () => {
      history.Index += 1;
      const step = history.Points[history.Index] as Step;
      steps.redone.push(step.value);
      place.range = step.SelectRangeRedo as string;
      place.sheet = (step.RedoSheetId ?? step.UndoSheetId) as string;
    },
    _sendCanUndoRedo: () => {
      steps.shown += 1;
    },
  };
  const asked: ((result: Answer) => void)[] = [];
  const cellEditor = { isOpened: false };
  const workbook: EditedWorkbook = {
    cellEditor,
    _onEditCell: () => {
      workbook.collaborativeEditing.onEndCheckLock((isGranted: boolean) => {
        if (!isGranted) cellEditor.isOpened = false;
      });
      cellEditor.isOpened = true;
    },
    collaborativeEditing: {
      onEndCheckLock: (callback) => {
        asked.push((result) => workbook.collaborativeEditing.onCallbackAskLock(result, callback));
      },
      onCallbackAskLock: (result, callback) => callback?.(!result.error),
    },
  };
  takeBackRefusedCells(workbook, history);
  /** Öffnet eine Zelle; gibt zurück, wie das Relay auf ihre Frage antwortet. */
  const open = (range: string) => {
    place.range = range;
    workbook._onEditCell();
    return asked.at(-1) as (result: Answer) => void;
  };
  /** Enter: Der Wert kommt ins Blatt, solange die Zelle noch offen ist (cell/view/CellEditorView.js `close`). */
  const enter = (next: string) => {
    history.Create_NewPoint();
    cellEditor.isOpened = false;
    place.range = next;
  };
  const values = () => (history.Points as Step[]).slice(0, history.Index + 1).map(({ value }) => value);
  return { steps, history, place, cellEditor, workbook, open, enter, values };
};

describe("takeBackRefusedCells", () => {
  it("nimmt den Wert zurück, den Enter vor der Absage übernahm", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    answer(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
    expect(sheet.history.Points).toHaveLength(1);
    expect(sheet.steps.shown).toBe(1);
  });

  it("lässt die Auswahl, wo sie inzwischen ist: Sonst überschriebe die nächste Eingabe den fremden Wert", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.place.sheet = "Blatt 2";
    answer(REFUSED);
    expect(sheet.place).toEqual({ sheet: "Blatt 2", range: "A2" });
  });

  it("lässt die nächste Zelle offen, wenn die Absage der vorigen gilt", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.open("A2");
    answer(REFUSED);
    expect(sheet.cellEditor.isOpened).toBe(true);
    expect(sheet.values()).toEqual(["alt"]);
    sheet.enter("A3");
    expect(sheet.values()).toEqual(["alt", "A2"]);
  });

  it("nimmt nur den abgelehnten Wert zurück, nicht die danach", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.open("A2");
    sheet.enter("A3");
    sheet.open("A3");
    sheet.enter("A4");
    answer(REFUSED);
    expect(sheet.values()).toEqual(["alt", "A2", "A3"]);
    expect(sheet.steps).toMatchObject({ undone: ["A3", "A2", "A1"], redone: ["A2", "A3"] });
    expect(sheet.place).toEqual({ sheet: "Blatt 1", range: "A4" });
    // Wer später selbst zurücknimmt, landet wieder dort, wo der Schritt war.
    expect(sheet.history.Points[1]).toMatchObject({ SelectRange: "vor A2", SelectRangeRedo: "nach A2" });
  });

  it("ordnet jede Absage ihrer Zelle zu, auch zwei hintereinander", () => {
    const sheet = start();
    const first = sheet.open("A1");
    sheet.enter("A2");
    const second = sheet.open("A2");
    sheet.enter("A3");
    first({ lock: {} });
    expect(sheet.values()).toEqual(["alt", "A1", "A2"]);
    second(REFUSED);
    expect(sheet.values()).toEqual(["alt", "A1"]);
  });

  it("schließt die Zelle, die noch offen ist, und lässt frühere Schritte stehen", () => {
    const sheet = start();
    sheet.open("A1")(REFUSED);
    expect(sheet.cellEditor.isOpened).toBe(false);
    expect(sheet.values()).toEqual(["alt"]);
  });

  it("behält den Wert, wenn nur keine Antwort kam, und lässt auch dann die nächste Zelle offen", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.open("A2");
    answer(TIMED_OUT);
    expect(sheet.values()).toEqual(["alt", "A1"]);
    expect(sheet.cellEditor.isOpened).toBe(true);
  });

  it("hält andere Schritte nicht für den Wert: Escape übernimmt keinen", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.cellEditor.isOpened = false;
    sheet.history.Create_NewPoint();
    answer(REFUSED);
    expect(sheet.steps.undone).toEqual([]);
    expect(sheet.values()).toEqual(["alt", "A1"]);
  });

  it("holt „Wiederholen“ einen abgelehnten Wert nicht zurück, den die Person schon selbst zurücknahm", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.history.Undo();
    answer(REFUSED);
    expect(sheet.steps.undone).toEqual(["A1"]);
    expect(sheet.history.Points).toHaveLength(1);
  });

  it("nimmt nichts zurück, was schon gesendet ist", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.history.Points.length = 0;
    sheet.history.Index = -1;
    sheet.open("A2");
    sheet.enter("A3");
    answer(REFUSED);
    expect(sheet.values()).toEqual(["A2"]);
  });

  it("lässt andere Fragen nach Sperren, wie sie sind", () => {
    const sheet = start();
    const answers: boolean[] = [];
    sheet.workbook.collaborativeEditing.onCallbackAskLock(REFUSED, (isGranted) => answers.push(isGranted));
    expect(answers).toEqual([false]);
  });
});
