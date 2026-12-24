import { describe, expect, it } from "vitest";
import { type EditedWorkbook, type SheetHistory, takeBackRefusedCells } from "../src/refused-cell";

/** Eine Tabelle, die auf die Sperre wartet; `refuse` ist die Absage des Relays. */
const start = () => {
  const calls: string[] = [];
  const waiting = { now: false };
  const history: SheetHistory & { Points: string[]; Index: number } = {
    Points: ["alt"],
    Index: 0,
    Undo: () => {
      calls.push(`zurück: ${history.Points[history.Index]}`);
      history.Index -= 1;
    },
    Clear_Redo: () => {
      history.Points.length = history.Index + 1;
    },
  };
  const workbook: EditedWorkbook = {
    _onEditCell: (...args) => {
      calls.push(`öffnen ${args.join()}`);
      waiting.now = true;
    },
    collaborativeEditing: { getGlobalLock: () => waiting.now, onStopEditCell: () => calls.push("absage") },
  };
  takeBackRefusedCells(workbook, history);
  const enter = (value: string) => {
    history.Points.push(value);
    history.Index = history.Points.length - 1;
  };
  const sent = () => {
    history.Points.length = 0;
    history.Index = -1;
  };
  return {
    calls,
    history,
    enter,
    sent,
    workbook,
    refuse: () => workbook.collaborativeEditing.onStopEditCell(),
  };
};

describe("takeBackRefusedCells", () => {
  it("nimmt den Wert zurück, den Enter vor der Absage übernahm", () => {
    const sheet = start();
    sheet.workbook._onEditCell("e", "f");
    sheet.enter("Anna");
    sheet.refuse();
    expect(sheet.calls).toEqual(["öffnen e,f", "absage", "zurück: Anna"]);
    expect(sheet.history.Points).toEqual(["alt"]);
  });

  it("lässt frühere Schritte stehen, wenn die Zelle noch offen war", () => {
    const sheet = start();
    sheet.workbook._onEditCell();
    sheet.refuse();
    expect(sheet.history.Points).toEqual(["alt"]);
  });

  it("nimmt den Wert auch zurück, wenn die Person vor der Antwort schon weitertippt", () => {
    const sheet = start();
    sheet.workbook._onEditCell();
    sheet.enter("Anna");
    sheet.workbook._onEditCell();
    sheet.refuse();
    expect(sheet.history.Points).toEqual(["alt"]);
  });

  it("nimmt auch zurück, wenn das Frühere inzwischen gesendet ist", () => {
    const sheet = start();
    sheet.workbook._onEditCell();
    sheet.sent();
    sheet.enter("Anna");
    sheet.refuse();
    expect(sheet.history.Points).toEqual([]);
  });

  it("nimmt nichts zurück, was schon gesendet ist", () => {
    const sheet = start();
    sheet.workbook._onEditCell();
    sheet.enter("Anna");
    sheet.sent();
    sheet.refuse();
    expect(sheet.calls.at(-1)).toBe("absage");
  });
});
