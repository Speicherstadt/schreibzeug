import { describe, expect, it } from "vitest";
import { type CollaborativeUndo, retryBlockedUndo } from "../src/blocked-undo";

/** Die Engine, soweit es das Zurücknehmen angeht (sdkjs common/CollaborativeEditingBase.js). */
const start = () => {
  const calls: string[] = [];
  const locks = { count: 0 };
  const editing: CollaborativeUndo = {
    Get_GlobalLock: () => locks.count > 0,
    Set_GlobalLock: (isLocked) => {
      locks.count = Math.max(0, locks.count + (isLocked ? 1 : -1));
    },
    Undo: () => {
      if (!editing.Get_GlobalLock()) calls.push("zurückgenommen");
    },
  };
  const api = {
    CoAuthoringApi: { unSaveLock: () => calls.push("Speichern beendet") },
    forceSaveUndoRequest: false,
  };
  retryBlockedUndo(api, editing);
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
  return { calls, editing, api, requestUndo, saveNow };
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
});
