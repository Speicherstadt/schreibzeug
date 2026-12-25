import { describe, expect, it } from "vitest";
import { type EditedWorkbook, type SheetHistory, takeBackRefusedCells } from "../src/refused-cell";

type Step = SheetHistory["Points"][number] & { value: string };
const stepOf = (value: string): Step => ({ value, SelectRange: "davor", UndoSheetId: "Blatt 1" });

const REFUSED = { error: "Already locked by anna1" };
const TIMED_OUT = { error: "Timed out" };

/** Eine Tabelle, die auf die Antwort zu ihrer Sperre wartet. */
const start = () => {
  const undone: Step[] = [];
  const waiting = { now: false };
  const place = { sheet: "Blatt 1", range: "A1" };
  const history: SheetHistory & { Points: Step[]; Index: number } = {
    Points: [stepOf("alt")],
    Index: 0,
    workbook: {
      getActiveWs: () => ({ getId: () => place.sheet, getSelection: () => ({ getLast: () => place.range }) }),
    },
    Undo: () => {
      undone.push(history.Points[history.Index] as Step);
      history.Index -= 1;
    },
    Clear_Redo: () => {
      history.Points.length = history.Index + 1;
    },
  };
  const opened: unknown[][] = [];
  const workbook: EditedWorkbook = {
    _onEditCell: (...args) => {
      opened.push(args);
      waiting.now = true;
    },
    collaborativeEditing: {
      getGlobalLock: () => waiting.now,
      onCallbackAskLock: (result) => {
        waiting.now = false;
        if (result.error) workbook.collaborativeEditing.onStopEditCell();
      },
      onStopEditCell: () => {},
    },
  };
  takeBackRefusedCells(workbook, history);
  const enter = (value: string) => {
    history.Points.splice(history.Index + 1, Number.POSITIVE_INFINITY, stepOf(value));
    history.Index += 1;
    place.range = "A2";
  };
  const sent = () => {
    history.Points.length = 0;
    history.Index = -1;
  };
  const answer = (result: { error?: string }) => workbook.collaborativeEditing.onCallbackAskLock(result);
  const values = () => (history.Points as Step[]).slice(0, history.Index + 1).map(({ value }) => value);
  return {
    undone,
    opened,
    history,
    place,
    enter,
    sent,
    answer,
    values,
    open: workbook._onEditCell,
    editing: workbook.collaborativeEditing,
  };
};

describe("takeBackRefusedCells", () => {
  it("nimmt den Wert zurück, den Enter vor der Absage übernahm", () => {
    const sheet = start();
    sheet.open("e", "f");
    sheet.enter("Anna");
    sheet.answer(REFUSED);
    expect(sheet.opened).toEqual([["e", "f"]]);
    expect(sheet.values()).toEqual(["alt"]);
  });

  it("lässt die Auswahl, wo sie inzwischen ist: Sonst überschriebe die nächste Eingabe den fremden Wert", () => {
    const sheet = start();
    sheet.open();
    sheet.enter("Anna");
    sheet.place.sheet = "Blatt 2";
    sheet.answer(REFUSED);
    expect(sheet.undone).toEqual([{ value: "Anna", SelectRange: "A2", UndoSheetId: "Blatt 2" }]);
  });

  it("behält den Wert, wenn nur keine Antwort kam oder die Sperre gewährt ist", () => {
    for (const result of [TIMED_OUT, {}]) {
      const sheet = start();
      sheet.open();
      sheet.enter("Anna");
      sheet.answer(result);
      expect(sheet.values()).toEqual(["alt", "Anna"]);
    }
  });

  it("lässt frühere Schritte stehen, wenn die Zelle noch offen war oder die Sperre schon bekannt", () => {
    const sheet = start();
    sheet.open();
    sheet.answer(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
    // Eine bekannte Sperre lehnt die Engine selbst ab, ohne zu fragen.
    sheet.editing.onStopEditCell();
    expect(sheet.values()).toEqual(["alt"]);
  });

  it("nimmt den Wert auch zurück, wenn die Person vor der Antwort schon weitertippt", () => {
    const sheet = start();
    sheet.open();
    sheet.enter("Anna");
    sheet.open();
    sheet.answer(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
  });

  it("behält einen Schritt, der nur wiederholt wurde", () => {
    const sheet = start();
    sheet.enter("wiederholt");
    sheet.history.Index -= 1;
    sheet.open();
    sheet.history.Index += 1;
    sheet.answer(REFUSED);
    expect(sheet.values()).toEqual(["alt", "wiederholt"]);
  });

  it("nimmt auch zurück, wenn das Frühere inzwischen gesendet ist, aber nichts Gesendetes", () => {
    const sheet = start();
    sheet.open();
    sheet.sent();
    sheet.enter("Anna");
    sheet.answer(REFUSED);
    expect(sheet.values()).toEqual([]);
    sheet.open();
    sheet.enter("Ben");
    sheet.sent();
    sheet.answer(REFUSED);
    expect(sheet.undone).toHaveLength(1);
  });
});
