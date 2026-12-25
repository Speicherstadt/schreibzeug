import { describe, expect, it } from "vitest";
import { keepTyped, leaveTextBoxOnEscape } from "../src/pdf-typed";

/** Eine Engine mit einem offenen Feld, in das jemand tippt; sein Wert steht hinter dem Getippten. */
const typingInto = ({ needsCommit = true, isText = true } = {}) => {
  const steps: string[] = [];
  class Field {
    text = "Anna";
    value = "";
    needCommit = needsCommit;
    cursor = 0;
    GetDocContent = () => ({
      MoveCursorToEndPos: () => {
        this.cursor = this.text.length;
      },
    });
    IsInForm = () => true;
    IsNeedCommit = () => this.needCommit;
    SetNeedCommit = (isNeeded: boolean) => {
      this.needCommit = isNeeded;
    };
    UndoNotAppliedChanges = () => {
      this.text = this.value;
      this.needCommit = false;
    };
  }
  if (isText)
    Object.assign(Field.prototype, {
      UpdateDisplayValue(this: Field, text: string) {
        this.text = text;
      },
    });
  const field = new Field() as Field & { UpdateDisplayValue?: (text: string) => void };
  const typed = { steps: 1 };
  const switches = (name: string) => () => void steps.push(name);
  const doc = {
    activeForm: field as Field | null,
    History: { TurnOff: switches("off"), TurnOn: switches("on") },
    LocalHistory: { Can_Undo: () => typed.steps > 0, Can_Redo: () => typed.steps < 1 },
    SetGlobalHistory: switches("document"),
    SetLocalHistory: switches("field"),
    DoUndo: () => {
      typed.steps -= 1;
      field.text = "";
    },
    BlurActiveObject: () => {},
    CollaborativeEditing: {
      received: "Ben",
      /** Der Cursor kommt danach wieder an seine alte Stelle; dahinter steht dann vielleicht kein Text mehr. */
      Apply_Changes() {
        const cursor = field.text.length;
        this.Apply_OtherChanges();
        if (cursor > field.text.length) throw new Error("cursor behind the text");
      },
      /** Wie bei einer gewählten Option: Danach ist für die Engine nichts mehr zu übernehmen. */
      Apply_OtherChanges() {
        field.value = this.received;
        if (field.UpdateDisplayValue) field.UpdateDisplayValue(this.received);
        else field.text = this.received;
        field.needCommit = false;
      },
    },
  };
  keepTyped(doc as never);
  const receive = () => doc.CollaborativeEditing.Apply_Changes();
  return { doc, field, steps, receive };
};

describe("keepTyped", () => {
  it("keeps what is being typed when someone else changes the field, to be taken over on leaving", () => {
    const { field, receive } = typingInto();
    receive();
    expect(field).toMatchObject({ text: "Anna", value: "Ben", needCommit: true });
    // Danach setzt die Engine Text wieder selbst, etwa nach Escape.
    field.UpdateDisplayValue?.("Ben");
    expect(field.text).toBe("Ben");
  });

  it("goes on after an error while applying", () => {
    const { doc, field } = typingInto();
    const fail = () => {
      throw new Error("engine");
    };
    Object.defineProperty(doc.CollaborativeEditing, "received", { get: fail });
    expect(() => doc.CollaborativeEditing.Apply_Changes()).toThrow("engine");
    expect(Object.hasOwn(field, "UpdateDisplayValue")).toBe(false);
  });

  it("shows a shorter value where nothing has been typed only once the cursor is back in place", () => {
    const { field, receive } = typingInto({ needsCommit: false });
    receive();
    expect(field).toMatchObject({ text: "Ben", needCommit: false, cursor: 3 });
  });

  it("leaves fields without text to the engine", () => {
    const { doc, field } = typingInto({ isText: false });
    doc.CollaborativeEditing.Apply_OtherChanges();
    expect(field).toMatchObject({ text: "Ben", needCommit: false });
  });

  it("has nothing to make up for once the field has been left", () => {
    const { doc, field, receive } = typingInto();
    receive();
    doc.BlurActiveObject();
    doc.DoUndo();
    expect(field).toMatchObject({ text: "", needCommit: true });
  });

  it("shows the other person's value once undo has taken back all that was typed", () => {
    const { doc, field, steps, receive } = typingInto();
    receive();
    doc.DoUndo();
    expect(field).toMatchObject({ text: "Ben", needCommit: false });
    expect(steps).toEqual(["document", "off", "on", "field"]);
  });

  it("shows it also when it comes only after that", () => {
    const { doc, field, receive } = typingInto();
    doc.DoUndo();
    receive();
    expect(field).toMatchObject({ text: "Ben", needCommit: false });
  });

  it("leaves undo to the engine while nobody else has changed the field", () => {
    const { doc, field, steps } = typingInto();
    doc.DoUndo();
    expect(field).toMatchObject({ text: "", needCommit: true });
    expect(steps).toEqual([]);
  });
});

describe("keepTyped in a text box on the page", () => {
  /** Eine Engine mit einem Textfeld auf der Seite; `open`: jemand tippt darin. */
  const typingIntoBox = ({ open = true, typedSteps = 1 } = {}) => {
    class Box {
      text = "Anna";
      value = "";
      GetDocContent = () => ({ MoveCursorToEndPos: () => {} });
      IsFreeText = () => true;
      IsInTextBox = () => open;
      private_UpdateRichContent() {
        this.text = this.value;
      }
    }
    const box = new Box();
    const typed = { steps: typedSteps, undone: 0, writesTo: "box" };
    const doc = {
      activeForm: null,
      mouseDownAnnot: box,
      History: { TurnOff: () => {}, TurnOn: () => {} },
      LocalHistory: { Can_Undo: () => typed.steps > 0, Can_Redo: () => typed.undone > 0 },
      SetGlobalHistory: () => {
        typed.writesTo = "document";
      },
      SetLocalHistory: () => {},
      /** Ist das Textfeld gelöscht, lässt die Engine dessen Verlauf offen. */
      BlurActiveObject: () => {},
      DoUndo: () => {
        typed.steps -= 1;
        typed.undone += 1;
        box.text = "";
      },
      CollaborativeEditing: {
        Apply_Changes() {
          this.Apply_OtherChanges();
        },
        Apply_OtherChanges() {
          box.value = "Ben";
          box.private_UpdateRichContent();
        },
      },
    };
    keepTyped(doc as never);
    return { box, doc, typed };
  };

  it("keeps what is being typed, and shows the other person's text once that is undone", () => {
    const { box, doc } = typingIntoBox();
    doc.CollaborativeEditing.Apply_Changes();
    expect(box).toMatchObject({ text: "Anna", value: "Ben" });
    doc.DoUndo();
    expect(box.text).toBe("Ben");
  });

  it("writes into the document again once the box is left, even if someone else has deleted it", () => {
    const { doc, typed } = typingIntoBox();
    doc.BlurActiveObject();
    expect(typed.writesTo).toBe("document");
  });

  it("shows the other person's text in a box nobody is typing into", () => {
    for (const state of [{ open: false }, { typedSteps: 0 }]) {
      const { box, doc } = typingIntoBox(state);
      doc.CollaborativeEditing.Apply_Changes();
      expect(box.text).toBe("Ben");
    }
  });
});

describe("leaveTextBoxOnEscape", () => {
  const escapeIn = (annotation: object | null) => {
    const calls: string[] = [];
    const doc = {
      mouseDownAnnot: annotation,
      BlurActiveObject: () => void calls.push("leave"),
      EscapeForm: () => void calls.push("escape"),
    };
    leaveTextBoxOnEscape(doc as never);
    doc.EscapeForm();
    return calls;
  };

  it("takes over what is in an open text box", () => {
    expect(escapeIn({ IsFreeText: () => true, IsInTextBox: () => true })).toEqual(["leave", "escape"]);
  });

  it("leaves everything else to the engine", () => {
    // Eine Form ist kein Textfeld, auch wenn jemand hineinschreibt; eine Notiz hat kein `IsInTextBox`.
    const others = [
      null,
      { IsFreeText: () => true, IsInTextBox: () => false },
      { IsFreeText: () => false, IsInTextBox: () => true },
      { IsFreeText: () => false },
    ];
    for (const annotation of others) expect(escapeIn(annotation)).toEqual(["escape"]);
  });
});
