import { describe, expect, it } from "vitest";
import { keepTypedInTextBox } from "../src/pdf-typed-text-box";

/** Eine Engine mit einem offenen Textfeld auf der Seite; `rich` ist sein Text, `shown` steht darin. */
const typingInto = ({ typed = true, allSelected = false } = {}) => {
  const steps: string[] = [];
  const state = { typed, isOpen: true, isUsed: true, isLoading: false, cursor: 0 };
  const prototype = {
    private_UpdateRichContent(this: { shown: string; rich: string }) {
      this.shown = this.rich;
    },
  };
  const box = Object.assign(Object.create(prototype) as typeof prototype, {
    rich: "Ort",
    shown: typed ? "Ort und" : "Ort",
    IsFreeText: () => true,
    IsInTextBox: () => state.isOpen,
    IsUseInDocument: () => state.isUsed,
    SetInTextBox: (isOpen: boolean) => {
      state.isOpen = isOpen;
      state.typed = false;
    },
    GetDocContent: () => ({
      IsSelectedAll: () => allSelected,
      SelectAll: () => void steps.push("select all"),
      MoveCursorToEndPos: () => {
        state.cursor = box.shown.length;
      },
    }),
    Blur: () => {
      box.rich = box.shown;
    },
  });
  const doc = {
    mouseDownAnnot: box as typeof box | null,
    History: { TurnOff: () => steps.push("off"), TurnOn: () => steps.push("on") },
    LocalHistory: { Can_Undo: () => state.typed },
    DoUndo: () => {
      state.typed = false;
      box.shown = "Ort";
    },
    BlurActiveObject: () => {
      steps.push("leave");
      doc.mouseDownAnnot = null;
    },
    CollaborativeEditing: {
      m_aEndLoadCallbacks: [] as (() => void)[],
      Get_GlobalLock: () => state.isLoading,
      received: "Datum",
      Apply_Changes() {
        this.Apply_OtherChanges();
        // Ist es weg, leert die Engine seinen Verlauf.
        if (!state.isUsed) state.typed = false;
      },
      Apply_OtherChanges() {
        doc.BlurActiveObject();
        box.rich = this.received;
        box.private_UpdateRichContent();
      },
    },
  };
  keepTypedInTextBox(doc as never);
  return { doc, box, state, steps, receive: () => doc.CollaborativeEditing.Apply_Changes() };
};

describe("keepTypedInTextBox", () => {
  it("keeps what is being typed, and shows the other text once all of it is undone", () => {
    const { doc, box, state, steps, receive } = typingInto();
    receive();
    expect(box).toMatchObject({ shown: "Ort und", rich: "Datum" });
    expect(steps).toEqual([]);
    doc.DoUndo();
    expect(box.shown).toBe("Datum");
    expect(state).toMatchObject({ isOpen: true, cursor: 5 });
    expect(steps).toEqual(["off", "on"]);
  });

  it("shows the other text at once where nothing has been typed, and keeps everything selected", () => {
    const { box, steps, receive } = typingInto({ typed: false, allSelected: true });
    receive();
    expect(box.shown).toBe("Datum");
    expect(steps).toEqual(["off", "on", "select all"]);
  });

  it("takes over what was typed if the text box is gone, once the others' pictures are there", () => {
    const { doc, box, state, steps, receive } = typingInto();
    Object.assign(state, { isUsed: false, isLoading: true });
    receive();
    expect(box.rich).toBe("Datum");
    for (const loaded of doc.CollaborativeEditing.m_aEndLoadCallbacks) loaded();
    expect(box.rich).toBe("Ort und");
    expect(steps).toEqual(["leave"]);
  });

  it("keeps the other text of a text box that is gone and in which nothing was typed", () => {
    const { box, state, receive } = typingInto({ typed: false });
    state.isUsed = false;
    receive();
    expect(box.rich).toBe("Datum");
  });

  it("lets the engine show text itself again after an error, after leaving and without an open text box", () => {
    const { doc, box, state, receive } = typingInto();
    Object.defineProperty(doc.CollaborativeEditing, "received", {
      configurable: true,
      get: () => {
        throw new Error("engine");
      },
    });
    expect(receive).toThrow("engine");
    expect(Object.hasOwn(box, "private_UpdateRichContent")).toBe(false);
    Object.defineProperty(doc.CollaborativeEditing, "received", { value: "Datum" });
    state.isOpen = false;
    receive();
    expect(box.shown).toBe("Datum");
  });
});
