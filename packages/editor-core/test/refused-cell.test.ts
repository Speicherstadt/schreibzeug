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
  const seen: string[] = [];
  /** Undo und Redo springen zum Schritt und zeichnen neu (cell/model/History.js `UndoRedoEnd`). */
  const jumpTo = ({ value }: Step) => {
    const { handlers } = history.workbook;
    handlers.trigger("showWorksheet", "Blatt 1");
    handlers.trigger("drawWS");
    handlers.trigger("setSelection", value);
  };
  const history: SheetHistory & { Points: Step[]; Index: number } = {
    Points: [{ value: "alt" }],
    Index: 0,
    workbook: {
      getActiveWs: () => ({
        getId: () => place.sheet,
        // M1 bis M3 sind verbunden.
        getMergedByCell: (_row, col) => (col === "M".charCodeAt(0) ? { r1: 1, c1: col } : null),
        getSelection: () => ({
          activeCell: { row: Number(place.range.slice(1)), col: place.range.charCodeAt(0) },
        }),
      }),
      handlers: {
        trigger: (event, value) => {
          seen.push(event);
          if (event === "showWorksheet") place.sheet = value as string;
          if (event !== "setSelection") return;
          // In einer Formel gibt es keine Auswahl (cell/view/WorksheetView.js `cloneSelection`).
          if (place.range === "Formel")
            throw new TypeError("Cannot read properties of null (reading 'clean')");
          place.range = value as string;
        },
      },
    },
    Create_NewPoint: () => {
      history.Points.splice(history.Index + 1, Number.POSITIVE_INFINITY, { value: place.range });
      history.Index += 1;
      return true;
    },
    Undo: () => {
      const step = history.Points[history.Index] as Step;
      steps.undone.push(step.value);
      history.Index -= 1;
      jumpTo(step);
    },
    Redo: () => {
      history.Index += 1;
      const step = history.Points[history.Index] as Step;
      steps.redone.push(step.value);
      jumpTo(step);
    },
    _sendCanUndoRedo: () => {
      steps.shown += 1;
    },
  };
  const asked: ((result: Answer) => void)[] = [];
  /** Zellen, deren fremder Wert angekommen, aber noch nicht im Blatt ist. */
  const waiting = new Set<string>();
  /** Antworten, wie die Engine sie bekam: Nach einem Ja trägt sie die Sperre als eigene ein. */
  const registered: object[] = [];
  /** Der Wert kommt ins Blatt, solange die Zelle noch offen ist (cell/view/CellEditorView.js `close`). */
  const cellEditor = {
    isOpened: false,
    close: (isSaved?: boolean) => {
      if (isSaved) history.Create_NewPoint();
      cellEditor.isOpened = false;
      return true;
    },
  };
  const workbook: EditedWorkbook = {
    cellEditor,
    _onEditCell: () => {
      workbook.collaborativeEditing.m_arrCheckLocks = [{ range: place.range }];
      workbook.collaborativeEditing.onEndCheckLock((isGranted: boolean) => {
        if (!isGranted) cellEditor.isOpened = false;
      });
      cellEditor.isOpened = true;
    },
    collaborativeEditing: {
      m_arrCheckLocks: [],
      getLockIntersection: (wanted) => waiting.has((wanted as { range: string }).range) && {},
      onEndCheckLock: (callback) => {
        asked.push((result) => workbook.collaborativeEditing.onCallbackAskLock(result, callback));
      },
      onCallbackAskLock: (result, callback) => {
        registered.push(result);
        callback?.(!result.error);
      },
    },
  };
  takeBackRefusedCells(workbook, history);
  /** Öffnet eine Zelle; gibt zurück, wie das Relay auf ihre Frage antwortet. */
  const open = (range: string) => {
    place.range = range;
    workbook._onEditCell();
    return asked.at(-1) as (result: Answer) => void;
  };
  /** Enter übernimmt den Wert, und die Auswahl geht weiter. */
  const enter = (next: string) => {
    workbook.cellEditor.close(true);
    place.range = next;
  };
  const values = () => (history.Points as Step[]).slice(0, history.Index + 1).map(({ value }) => value);
  return {
    seen,
    steps,
    history,
    place,
    cellEditor,
    workbook,
    waiting,
    registered,
    asked,
    open,
    enter,
    values,
  };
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
    // Neu gezeichnet wird trotzdem, und wer später selbst zurücknimmt, springt wieder zum Schritt.
    expect(sheet.seen).toContain("drawWS");
    sheet.history.Undo();
    expect(sheet.place.range).toBe("A3");
  });

  it("nimmt auch zurück, während die Person eine Formel schreibt", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.open("Formel");
    answer(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
    expect(sheet.cellEditor.isOpened).toBe(true);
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
    sheet.workbook.cellEditor.close(false);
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

  it("hält eine erlaubte Änderung, die erst jetzt ankommt, nicht für den Wert der offenen Zelle", () => {
    // Entf in einer anderen Zelle: Ihr Schritt entsteht mit der Antwort, dann ist A1 schon offen.
    const sheet = start();
    const deleteStep = () => sheet.history.Create_NewPoint();
    const open = sheet.open("A1");
    deleteStep();
    open(REFUSED);
    expect(sheet.steps.undone).toEqual([]);

    const entered = sheet.open("A1");
    deleteStep();
    const [deleted] = sheet.history.Points.slice(-1);
    sheet.enter("A2");
    entered(REFUSED);
    expect(sheet.history.Points.at(-1)).toBe(deleted);
  });

  it("nimmt zwei abgelehnte Werte derselben Zelle zusammen zurück, den späteren zuerst", () => {
    // Der spätere Schritt trägt den früheren als alten Wert und brächte ihn sonst wieder.
    const sheet = start();
    const first = sheet.open("A1");
    sheet.enter("A2");
    const second = sheet.open("A1");
    sheet.enter("A2");
    const [, x, y] = sheet.history.Points;
    if (x) x.value = "x";
    if (y) y.value = "y";
    first(REFUSED);
    expect(sheet.values()).toEqual(["alt", "x", "y"]);
    second(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
    expect(sheet.steps).toMatchObject({ undone: ["y", "x"], redone: [] });
  });

  it("erkennt eine verbundene Zelle wieder, auch wenn die Person von unten hineingeht", () => {
    const sheet = start();
    const first = sheet.open("M1");
    sheet.enter("M4");
    const second = sheet.open("M3");
    sheet.enter("M4");
    first(REFUSED);
    second(REFUSED);
    expect(sheet.steps.undone).toEqual(["M3", "M1"]);
  });

  it("nimmt den Wert auch zurück, wenn die Engine die schon geschlossene Zelle noch einmal schließt", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A2");
    sheet.workbook.cellEditor.close(false);
    answer(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
  });

  it("nimmt den verbesserten Wert zurück, wenn der erste eine ungültige Formel war", () => {
    const sheet = start();
    const answer = sheet.open("A1");
    sheet.enter("A1");
    // Die Engine wirft den Schritt der ungültigen Formel weg, und die Zelle bleibt offen.
    sheet.history.Points.pop();
    sheet.history.Index -= 1;
    sheet.cellEditor.isOpened = true;
    sheet.enter("A2");
    answer(REFUSED);
    expect(sheet.values()).toEqual(["alt"]);
  });

  it("lässt die Engine fragen, wenn sie statt einer Funktion `true` übergibt: Ausschneiden auf ein anderes Blatt", () => {
    const sheet = start();
    const { collaborativeEditing } = sheet.workbook;
    // cell/view/WorksheetView.js `moveRangeHandle`
    collaborativeEditing.onEndCheckLock(true as unknown as () => void);
    expect(sheet.asked).toHaveLength(1);
  });

  it("lässt andere Fragen nach Sperren, wie sie sind", () => {
    const sheet = start();
    const answers: boolean[] = [];
    sheet.workbook.collaborativeEditing.onCallbackAskLock(REFUSED, (isGranted) => answers.push(isGranted));
    expect(answers).toEqual([false]);
  });

  describe("das Ja kommt erst nach dem Wert der anderen Person (#783)", () => {
    const GRANTED = { lock: {} };

    it("nimmt den eigenen Wert zurück wie nach einer Absage und lässt die nächste Zelle offen", () => {
      const sheet = start();
      const answer = sheet.open("A1");
      sheet.enter("A2");
      sheet.waiting.add("A1");
      sheet.open("A2");
      answer(GRANTED);
      expect(sheet.values()).toEqual(["alt"]);
      expect(sheet.cellEditor.isOpened).toBe(true);
    });

    it("schließt die Zelle, die noch offen ist", () => {
      const sheet = start();
      const answer = sheet.open("A1");
      sheet.waiting.add("A1");
      answer(GRANTED);
      expect(sheet.cellEditor.isOpened).toBe(false);
    });

    it("sagt auch anderen Änderungen ab, etwa Entf, und die Engine hält die Sperre nicht für ihre", () => {
      const sheet = start();
      const editing = sheet.workbook.collaborativeEditing;
      const answers: boolean[] = [];
      editing.m_arrCheckLocks = [{ range: "B1" }, { range: "A1" }];
      editing.onEndCheckLock((isGranted) => answers.push(isGranted));
      // Die Engine fragt inzwischen nach einer anderen Zelle und verwendet dafür dieselbe Liste.
      editing.m_arrCheckLocks.splice(0, 2, { range: "C1" });
      sheet.waiting.add("A1");
      sheet.asked.at(-1)?.(GRANTED);
      expect(answers).toEqual([false]);
      // Mit einer eigenen Sperre auf ein Diagramm ließe sie den nächsten Versuch zu, obwohl die fremde Änderung wartet.
      expect(sheet.registered).toEqual([{ error: expect.any(String) }]);
    });

    it("lässt Werte in Zellen stehen, in denen nichts wartet", () => {
      const sheet = start();
      const answer = sheet.open("A1");
      sheet.enter("A2");
      sheet.waiting.add("C7");
      answer(GRANTED);
      expect(sheet.values()).toEqual(["alt", "A1"]);
    });
  });
});
