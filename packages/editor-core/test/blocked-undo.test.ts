import { describe, expect, it } from "vitest";
import { type CollaborativeUndo, retryBlockedUndo } from "../src/blocked-undo";

/** Die Engine, soweit es das Zurücknehmen angeht (sdkjs common/CollaborativeEditingBase.js). */
const start = ({ isSheet = false } = {}) => {
  const calls: string[] = [];
  const state = {
    locks: 0,
    isAlone: false,
    isRecording: true,
    isEditingCell: false,
    hasUnsent: false,
    isFailing: false,
  };
  /** word/Editor/Table.js: `RemoveSelection` räumt nur in den Zellen auf, die gerade ausgewählt sind. */
  const table = {
    TableGrid: [],
    Selection: { Use: false },
    Content: [{ Content: [{ Content: { RemoveSelection: () => calls.push("Zelle aufgehoben") } }] }],
    RemoveSelection: () => {
      calls.push("Auswahl aufgehoben");
      table.Selection.Use = false;
    },
    GetStartMergedCell: () => null,
  };
  const content = {
    Selection: { Use: false, StartPos: 0, EndPos: 0 },
    Content: [table],
    RemoveSelection: table.RemoveSelection,
  };
  const editing: CollaborativeUndo = {
    Get_GlobalLock: () => state.locks > 0,
    Set_GlobalLock: (isLocked) => {
      // In Tabellen tut es nichts (cell/model/DrawingObjects/GlobalCounters.js).
      if (!isSheet) state.locks = Math.max(0, state.locks + (isLocked ? 1 : -1));
    },
    Undo: () => {
      if (editing.Get_GlobalLock()) return;
      // word/Editor/Table.js SetContentSelection wirft, wenn es ausgewählte Zellen nicht mehr gibt.
      if (state.isFailing || table.Selection.Use) throw new Error("Get_CellsCount");
      calls.push(state.isRecording ? "zurückgenommen" : "nur hier zurückgenommen");
    },
    Is_SingleUser: () => state.isAlone,
  };
  const api = {
    CoAuthoringApi: { unSaveLock: () => calls.push("Speichern beendet") },
    forceSaveUndoRequest: false,
    asc_Save: (isAutoSave: boolean) => calls.push(isAutoSave ? "speichert" : "von Hand"),
    /** Läuft alle 40 ms; zu zweit löst es die Vormerkung ein, allein nicht (word/api.js, cell/api.js). */
    _autoSaveInner: () => {
      calls.push("Takt");
    },
    WordControl: {
      m_oLogicDocument: {
        Controller: { GetCurrentTopDocContent: () => content },
        GetCurrentTable: () => table,
      },
    },
    asc_getCellEditMode: () => state.isEditingCell,
    ...(isSheet
      ? {
          wbModel: { aCollaborativeActions: [] as unknown[] },
          collaborativeEditing: {
            // Leert den Verlauf und schaltet ihn damit wieder ein (cell/model/History.js Clear).
            sendChanges: () => {
              calls.push("gesendet");
              state.isRecording = true;
            },
          },
        }
      : {}),
  };
  retryBlockedUndo(api, editing, () => ({
    Is_On: () => state.isRecording,
    Have_Changes: () => state.hasUnsent,
  }));
  /** cell/api.js `undo`, word/Editor/Document.js `Document_Undo` */
  const requestUndo = () => {
    editing.Set_GlobalLock(true);
    api.forceSaveUndoRequest = true;
  };
  /** word/api.js `_onSaveCallbackInner` */
  const saveNow = ({ isLoading = false } = {}) => {
    if (isLoading) editing.Set_GlobalLock(true);
    editing.Set_GlobalLock(false);
    editing.Undo();
    api.forceSaveUndoRequest = false;
  };
  return { calls, state, table, editing, api, requestUndo, saveNow };
};

describe("retryBlockedUndo", () => {
  it("lässt ein Zurücknehmen durch, das nichts aufhält", () => {
    const engine = start();
    engine.requestUndo();
    engine.saveNow();
    expect(engine.calls).toEqual(["zurückgenommen"]);
    expect(engine.editing.Get_GlobalLock()).toBe(false);
  });

  it("beendet das Speichern, wenn noch Schriften laden, und nimmt danach zurück (#497)", () => {
    const engine = start();
    engine.requestUndo();
    engine.saveNow({ isLoading: true });
    expect(engine.calls).toEqual(["Speichern beendet"]);
    expect(engine.api.forceSaveUndoRequest).toBe(false);

    // Die Schriften sind da: Die Sperre bleibt bis zum nächsten Speichern, damit niemand dazwischentippt.
    engine.editing.Set_GlobalLock(false);
    expect(engine.editing.Get_GlobalLock()).toBe(true);
    expect(engine.api.forceSaveUndoRequest).toBe(true);
    engine.saveNow();
    expect(engine.calls).toEqual(["Speichern beendet", "zurückgenommen"]);
    expect(engine.editing.Get_GlobalLock()).toBe(false);
  });

  it("versucht es wieder, wenn auch das nächste Speichern Schriften lädt", () => {
    const engine = start();
    engine.requestUndo();
    for (const isLoading of [true, true]) {
      engine.saveNow({ isLoading });
      engine.editing.Set_GlobalLock(false);
    }
    engine.saveNow();
    expect(engine.calls).toEqual(["Speichern beendet", "Speichern beendet", "zurückgenommen"]);
    engine.editing.Set_GlobalLock(true);
    engine.editing.Set_GlobalLock(false);
    expect(engine.api.forceSaveUndoRequest).toBe(false);
  });

  it("nimmt auch zurück, wenn die andere Person geht, während die Schriften laden", () => {
    const engine = start();
    engine.requestUndo();
    engine.saveNow({ isLoading: true });
    engine.state.isAlone = true;
    engine.editing.Set_GlobalLock(false);
    // Allein speichert die Engine nur eigene Änderungen, und die Sperre bliebe für immer.
    engine.api._autoSaveInner();
    expect(engine.calls).toEqual(["Speichern beendet", "speichert"]);
    engine.saveNow();
    engine.api._autoSaveInner();
    expect(engine.calls.slice(2)).toEqual(["zurückgenommen", "Takt"]);
    expect(engine.editing.Get_GlobalLock()).toBe(false);
  });

  it("sendet in der Tabelle, solange Schriften laden, und nimmt danach zurück: So schreibt sie gleich wieder mit", () => {
    const engine = start({ isSheet: true });
    engine.requestUndo();
    engine.state.isRecording = false; // cell/model/Workbook.js DeserializeHistory, bis die Schriften da sind
    engine.saveNow();
    // Bliebe der Verlauf aus, erführen die anderen nicht, was die Person inzwischen tut.
    expect(engine.calls).toEqual(["gesendet"]);
    expect(engine.state.isRecording).toBe(true);
    expect(engine.api.forceSaveUndoRequest).toBe(false);
    engine.api._autoSaveInner();
    expect(engine.api.forceSaveUndoRequest).toBe(true);
    engine.saveNow();
    expect(engine.calls).toEqual(["gesendet", "Takt", "zurückgenommen"]);
  });

  it("schließt dafür keine Zelle, in der die Person gerade schreibt", () => {
    const engine = start({ isSheet: true });
    engine.requestUndo();
    Object.assign(engine.state, { isAlone: true, isEditingCell: true });
    engine.api._autoSaveInner();
    engine.state.isEditingCell = false;
    engine.api._autoSaveInner();
    expect(engine.calls).toEqual(["Takt", "speichert"]);
  });

  it("behält in der Tabelle, was die Person inzwischen eingegeben hat, und nimmt dann nichts zurück", () => {
    // Mit dem Zurücknehmen sendet die Tabelle nur dieses und verwirft den Rest (cell/api.js _onSaveChanges).
    const ways = [
      (engine: ReturnType<typeof start>) => {
        engine.state.hasUnsent = true;
      },
      // Kamen fremde Änderungen dazu, liegt das Eigene hier (cell/model/Workbook.js DeserializeHistory).
      (engine: ReturnType<typeof start>) => engine.api.wbModel?.aCollaborativeActions.push([]),
    ];
    for (const typeOn of ways) {
      const engine = start({ isSheet: true });
      engine.requestUndo();
      typeOn(engine);
      engine.saveNow();
      engine.api._autoSaveInner();
      expect(engine.calls).toEqual(["gesendet", "Takt"]);
      expect(engine.api.forceSaveUndoRequest).toBe(false);
    }
  });

  it("nimmt im Text auch mit eigenem Ungesendetem zurück: Dort wartet die Eingabe so lange", () => {
    const engine = start();
    engine.requestUndo();
    engine.state.hasUnsent = true;
    engine.saveNow();
    expect(engine.calls).toEqual(["zurückgenommen"]);
  });

  it("hebt in einer Tabelle vorher jede Auswahl auf: Danach gibt es die Zellen vielleicht nicht mehr (#579)", () => {
    const engine = start();
    engine.table.Selection.Use = true;
    engine.requestUndo();
    engine.saveNow();
    // Die Zellen einzeln: „Zeile oberhalb einfügen“ lässt die alten in sich ausgewählt.
    expect(engine.calls).toEqual(["Auswahl aufgehoben", "Zelle aufgehoben", "zurückgenommen"]);
  });

  it("hebt sie auch in der Tabelle einer Folie auf, in einem Textfeld nicht", () => {
    const engine = start();
    const shown = { target: engine.table as object };
    const presentation = { GetCurrentController: () => ({ getTargetDocContent: () => shown.target }) };
    Object.assign(engine.api.WordControl, { m_oLogicDocument: presentation });
    engine.table.Selection.Use = true;
    engine.requestUndo();
    engine.saveNow();
    expect(engine.calls).toEqual(["Auswahl aufgehoben", "Zelle aufgehoben", "zurückgenommen"]);

    const { TableGrid: _grid, ...textBox } = engine.table;
    shown.target = { ...textBox, Selection: { Use: true } };
    engine.requestUndo();
    engine.saveNow();
    expect(engine.calls.slice(3)).toEqual(["zurückgenommen"]);
  });

  it("hebt sie auch auf, wenn die Auswahl vor oder nach der Tabelle beginnt (#579)", () => {
    for (const [StartPos, EndPos] of [
      [1, 0],
      [0, 1],
    ]) {
      const engine = start();
      const { table } = engine;
      // Reicht sie über mehrere Absätze oder Tabellen, nennt die Engine keine aktuelle Tabelle.
      const content = { Selection: { Use: true, StartPos, EndPos }, Content: [table, {}] };
      const text = { ...content, RemoveSelection: table.RemoveSelection };
      Object.assign(engine.api.WordControl.m_oLogicDocument, {
        Controller: { GetCurrentTopDocContent: () => text },
        GetCurrentTable: () => null,
      });
      table.Selection.Use = true;
      engine.requestUndo();
      engine.saveNow();
      expect(engine.calls).toEqual(["Auswahl aufgehoben", "Zelle aufgehoben", "zurückgenommen"]);
    }
  });

  it("setzt den Cursor danach aus einer Zelle, die eine verbundene verdeckt, in die sichtbare (#579)", () => {
    const engine = start();
    const covered = { Index: 1, Row: { Index: 2 }, GetVMerge: () => 2 };
    const visible = {
      MoveCursorToEndPos: () => engine.calls.push("ans Ende"),
      SetThisElementCurrent: () => engine.calls.push("Cursor gesetzt"),
    };
    const GetStartMergedCell = (cell: number, row: number) =>
      cell === 1 && row === 2 ? { Content: visible } : null;
    Object.assign(engine.table, { CurCell: covered, GetStartMergedCell });
    engine.requestUndo();
    engine.saveNow();
    expect(engine.calls).toEqual(["zurückgenommen", "ans Ende", "Cursor gesetzt"]);

    Object.assign(engine.table, { CurCell: { ...covered, GetVMerge: () => 1 } });
    engine.requestUndo();
    engine.saveNow();
    expect(engine.calls.slice(3)).toEqual(["zurückgenommen"]);
  });

  it("nimmt nach einem Fehler beim Zurücknehmen nicht noch etwas zurück (#579)", () => {
    const engine = start();
    engine.requestUndo();
    engine.state.isFailing = true;
    expect(() => engine.saveNow()).toThrow();
    expect(engine.api.forceSaveUndoRequest).toBe(false);
  });

  it("nimmt in der Tabelle nichts mehr zurück, wenn beim Laden der Schriften schon Neues da war", () => {
    const engine = start({ isSheet: true });
    engine.requestUndo();
    Object.assign(engine.state, { isRecording: false, hasUnsent: true });
    engine.saveNow();
    engine.api._autoSaveInner();
    expect(engine.calls).toEqual(["gesendet", "Takt"]);
    expect(engine.api.forceSaveUndoRequest).toBe(false);
  });
});
