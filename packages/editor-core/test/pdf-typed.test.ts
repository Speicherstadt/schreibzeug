import { describe, expect, it } from "vitest";
import { keepTyped } from "../src/pdf-typed";

/** Eine Engine mit einem offenen Feld, in das jemand tippt; sein Wert steht hinter dem Getippten. */
const typingInto = ({
  needsCommit = true,
  isText = true,
  isAllSelected = false,
  hasSteps = true,
}: {
  needsCommit?: boolean;
  isText?: boolean;
  isAllSelected?: boolean;
  hasSteps?: boolean;
} = {}) => {
  const steps: string[] = [];
  class Field {
    text = "Anna";
    /** Was die Engine zuletzt als Text gesetzt hat; Getipptes steht nur im Inhalt (pdf/src/forms/text.js). */
    _displayValue = "";
    _useDisplayValue = !needsCommit;
    value = "";
    needCommit = needsCommit;
    cursor = 0;
    selected = isAllSelected;
    isOpen = true;
    GetDocContent = () => ({
      IsSelectedAll: () => this.selected,
      SelectAll: () => void steps.push("select all"),
      MoveCursorToEndPos: () => {
        this.cursor = this.text.length;
      },
    });
    isUsed = true;
    IsInForm = () => this.isOpen;
    IsUseInDocument = () => this.isUsed;
    GetFullName = () => "name";
    GetParentPage = () => ({ fields: [this, { GetFullName: () => "ort" }] });
    GetValue = () => this.text;
    GetParentValue = () => this.value;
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
  // Ein Listenfeld hat nur das; sein Text sind die Optionen.
  Object.assign(Field.prototype, {
    SelectOption(this: Field) {
      this.text = "Ben";
    },
  });
  const field = new Field() as Field & {
    UpdateDisplayValue?: (text: string) => void;
    SelectOption?: () => void;
  };
  const typed = { steps: hasSteps ? 1 : 0, undone: 0, isInField: true };
  const switches = (name: string) => () => void steps.push(name);
  const doc = {
    activeForm: field as Field | null,
    History: { TurnOff: switches("off"), TurnOn: switches("on") },
    LocalHistory: { Can_Undo: () => typed.steps > 0, Can_Redo: () => typed.undone > 0 },
    GetHistory: () => (typed.isInField ? doc.LocalHistory : doc.History),
    SetGlobalHistory: switches("document"),
    SetLocalHistory: switches("field"),
    DoUndo: () => {
      typed.steps -= 1;
      typed.undone += 1;
      field.text = "";
    },
    BlurActiveObject: switches("blur"),
    EnterDownActiveField: switches("close"),
    /** Wie die Engine: nur Felder auf Seiten des Dokuments (pdf/src/document.js). */
    GetAllWidgets: (_name: string): unknown[] => (field.isUsed ? [field] : []),
    CommitField: (left: Field) => {
      steps.push("commit");
      if (doc.GetAllWidgets("name").includes(left)) left.value = left.text;
      left.needCommit = false;
    },
    CollaborativeEditing: {
      isLoading: false,
      m_aEndLoadCallbacks: [] as (() => void)[],
      Get_GlobalLock(): boolean {
        return this.isLoading;
      },
      Release_Locks: switches("release"),
      received: "Ben",
      /** Der Cursor kommt danach wieder an seine alte Stelle; dahinter steht dann vielleicht kein Text mehr. */
      Apply_Changes() {
        const cursor = field.text.length;
        this.Apply_OtherChanges();
        // Ist die Seite des Felds weg, verlässt die Engine es dabei und leert seinen Verlauf.
        if (!field.isUsed) typed.steps = 0;
        if (cursor > field.text.length) throw new Error("cursor behind the text");
      },
      /** Wie bei einer gewählten Option, die den Text auf beiden Wegen setzt. */
      Apply_OtherChanges() {
        doc.BlurActiveObject();
        doc.EnterDownActiveField();
        field.value = this.received;
        field.SelectOption?.();
        field.UpdateDisplayValue?.(this.received);
      },
    },
  };
  keepTyped(doc as never);
  const receive = () => doc.CollaborativeEditing.Apply_Changes();
  return { doc, field, steps, typed, receive };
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

  it("gives undo after leaving the other person's text, but only where something has been typed", () => {
    const typed = typingInto();
    typed.receive();
    expect(typed.field._displayValue).toBe("Ben");
    // Sonst hielte die Engine den fremden Wert schon für gezeigt.
    const open = typingInto({ needsCommit: false, hasSteps: false });
    open.receive();
    expect(open.field._displayValue).toBe("");
  });

  it("does not close the open field because of what someone else chooses or removes", () => {
    const { doc, steps, receive } = typingInto();
    receive();
    expect(steps).toEqual([]);
    doc.EnterDownActiveField();
    expect(steps).toEqual(["close"]);
  });

  it("takes over what was typed if the field has been removed, and writes into the document again", () => {
    const { doc, field, steps, receive } = typingInto();
    field.isUsed = false;
    receive();
    expect(field).toMatchObject({ text: "Anna", value: "Anna", needCommit: false });
    // Vorher freigegeben: Sonst nähme die Engine das Übernehmen zurück.
    expect(steps).toEqual(["release", "commit", "blur", "document"]);
    expect(doc.GetAllWidgets("name")).toEqual([]);
  });

  it("takes over a word the input method has not confirmed if the field has been removed", () => {
    const { field, receive } = typingInto({ needsCommit: false, hasSteps: true });
    field.isUsed = false;
    receive();
    expect(field.value).toBe("Anna");
  });

  it("shows the value of a removed field in which nothing was typed", () => {
    const { field, steps, receive } = typingInto({ needsCommit: false, hasSteps: false });
    field.isUsed = false;
    receive();
    expect(field).toMatchObject({ text: "Ben", value: "Ben" });
    expect(steps).not.toContain("commit");
  });

  it("waits for the others' pictures before it takes over what was typed on a removed page", () => {
    const { doc, field, steps, receive } = typingInto();
    field.isUsed = false;
    doc.CollaborativeEditing.isLoading = true;
    receive();
    expect(steps).not.toContain("commit");
    for (const loaded of doc.CollaborativeEditing.m_aEndLoadCallbacks) loaded();
    expect(field.value).toBe("Anna");
  });

  it("goes on after an error while applying", () => {
    const { doc, field } = typingInto();
    const fail = () => {
      throw new Error("engine");
    };
    Object.defineProperty(doc.CollaborativeEditing, "received", { get: fail });
    expect(() => doc.CollaborativeEditing.Apply_Changes()).toThrow("engine");
    for (const name of ["UpdateDisplayValue", "SelectOption"]) expect(Object.hasOwn(field, name)).toBe(false);
  });

  it("shows a shorter value where nothing has been typed only once the cursor is back in place", () => {
    const { field, receive } = typingInto({ needsCommit: false, hasSteps: false });
    receive();
    expect(field).toMatchObject({ text: "Ben", needCommit: false, cursor: 3 });
  });

  it("shows nothing and leaves the history alone once the field has been left with Enter or Escape", () => {
    const { doc, field, steps, receive } = typingInto();
    receive();
    Object.assign(field, { isOpen: false, needCommit: false, text: "An" });
    doc.CollaborativeEditing.Apply_Changes();
    // Bei geschlossenem Feld setzt die Engine den Text selbst.
    expect(field.text).toBe("Ben");
    expect(steps).not.toContain("field");
  });

  it("goes on writing into the history that was in use, not always into the field's", () => {
    const { typed, steps, receive } = typingInto({ needsCommit: false, hasSteps: false });
    typed.isInField = false;
    receive();
    expect(steps).toEqual(["document", "off", "on"]);
  });

  it("keeps a word the input method has not confirmed yet", () => {
    const { doc, field, receive } = typingInto({ needsCommit: false, hasSteps: true });
    receive();
    expect(field).toMatchObject({ text: "Anna", needCommit: false });
    // Verworfen und dann verlassen: Es gilt der fremde Wert.
    doc.DoUndo();
    doc.BlurActiveObject();
    expect(field.text).toBe("Ben");
  });

  it("keeps everything selected, so that the next key replaces the new value too", () => {
    const { field, steps, receive } = typingInto({
      needsCommit: false,
      hasSteps: false,
      isAllSelected: true,
    });
    receive();
    expect(steps).toContain("select all");
    expect(field.cursor).toBe(0);
  });

  it("leaves the cursor alone when the same value comes again", () => {
    const { field, steps, receive } = typingInto({ needsCommit: false, hasSteps: false });
    field.text = "Ben";
    receive();
    expect(field.cursor).toBe(0);
    expect(steps).toEqual([]);
  });

  it("leaves lists and other fields without text to the engine, even with an option to select", () => {
    const { doc, field } = typingInto({ isText: false });
    doc.CollaborativeEditing.Apply_OtherChanges();
    expect(field.text).toBe("Ben");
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
