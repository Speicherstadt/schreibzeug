import { describe, expect, it } from "vitest";
import { fillFormsWithoutWaiting, keepOneOptionChecked, keepRelayOrder } from "../src/pdf-form-together";

describe("fillFormsWithoutWaiting", () => {
  const [PROPS, DELETE, COMMENT] = [1, 2, 3];
  const [COMMIT, CLICK, PASTE] = [10, 11, 12];
  const win = {
    AscCommon: {
      changestype_Drawing_Props: PROPS,
      changestype_Delete: DELETE,
      global_mouseEvent: { ClickCount: 1 },
    },
    AscDFH: {
      historydescription_Pdf_FieldCommit: COMMIT,
      historydescription_Pdf_ClickCheckbox: CLICK,
      historydescription_Document_PasteHotKey: PASTE,
    },
  };
  /** Eine Engine; ihre beiden Prüfungen geben zurück, ob sie das Relay nicht fragen sollen. */
  const engine = ({
    inForm = null,
    action = 0,
    box = null,
  }: {
    inForm?: boolean | null;
    action?: number;
    box?: object | null;
  }) => {
    const doc = {
      activeForm: inForm === null ? null : { IsInForm: () => inForm },
      mouseDownAnnot: box,
      GetActionDescription: () => action,
      Document_Is_SelectionLocked: (
        _type: number,
        _data?: unknown,
        _ignoreCanEdit?: boolean,
        _objects?: object[],
        dontWait = false,
      ) => dontWait,
      EndSelectionLockCheck: (dontWait = false) => dontWait,
    };
    fillFormsWithoutWaiting(win as never, doc as never);
    return doc;
  };

  it("asks nobody for typing and deleting in an open field", () => {
    const doc = engine({ inForm: true });
    expect([PROPS, DELETE].map((type) => doc.Document_Is_SelectionLocked(type))).toEqual([true, true]);
  });

  it("still asks for a comment while a field is open, and without one for everything", () => {
    expect(engine({ inForm: true }).Document_Is_SelectionLocked(COMMENT)).toBe(false);
    for (const inForm of [false, null])
      expect(engine({ inForm }).Document_Is_SelectionLocked(PROPS)).toBe(false);
  });

  /** Ein Textfeld auf der Seite, das jemand anderes gerade festhält. */
  const heldTextBox = (isOpen: boolean) => {
    class Lock {
      Check() {
        checked.push("held");
      }
    }
    const checked: string[] = [];
    return { checked, IsFreeText: () => true, IsInTextBox: () => isOpen, Lock: new Lock() };
  };

  it("does not even check the lock for typing into an open text box on the page", () => {
    const box = heldTextBox(true);
    const doc = {
      mouseDownAnnot: box,
      activeForm: null,
      Document_Is_SelectionLocked() {
        box.Lock.Check();
        return box.checked.length > 0;
      },
      EndSelectionLockCheck: () => false,
    };
    fillFormsWithoutWaiting(win as never, doc as never);
    const isLocked = doc.Document_Is_SelectionLocked as (type: number) => boolean;
    expect(isLocked.call(doc, PROPS)).toBe(false);
    expect(isLocked.call(doc, COMMENT)).toBe(true);
  });

  it("asks nobody for the double click that opens a text box", () => {
    const closed = engine({ box: heldTextBox(false) });
    expect(closed.Document_Is_SelectionLocked(PROPS)).toBe(false);
    win.AscCommon.global_mouseEvent.ClickCount = 2;
    expect(closed.Document_Is_SelectionLocked(PROPS)).toBe(true);
    expect(engine({ box: { IsFreeText: () => false } }).Document_Is_SelectionLocked(PROPS)).toBe(false);
    win.AscCommon.global_mouseEvent.ClickCount = 1;
  });

  it("asks nobody when a field is left or a box is clicked, nor for pasting into a field", () => {
    const asksNobody = (action: number) => engine({ inForm: null, action }).EndSelectionLockCheck();
    expect([COMMIT, CLICK, PASTE].map(asksNobody)).toEqual([true, true, false]);
    expect(engine({ inForm: true, action: PASTE }).EndSelectionLockCheck()).toBe(true);
  });

  it("leaves it at that where the engine itself does not ask", () => {
    const doc = engine({ inForm: null, action: PASTE });
    expect(doc.Document_Is_SelectionLocked(COMMENT, null, false, undefined, true)).toBe(true);
    expect(doc.EndSelectionLockCheck(true)).toBe(true);
  });
});

describe("keepRelayOrder", () => {
  class Property {
    constructor(
      readonly Class: { value: string; IsForm?(): boolean; IsFreeText?(): boolean },
      readonly value: string,
    ) {}
    Redo() {
      this.Class.value = this.value;
    }
  }

  /** Ein Feld und eine Engine, die Fremdes einspielt wie common/CollaborativeEditingBase.js. */
  const engine = (kind: { IsForm?(): boolean; IsFreeText?(): boolean } = { IsForm: () => true }) => {
    const field = { value: "", IsNeedCommit: () => true, ...kind };
    const doc = {
      activeForm: null as object | null,
      History: { Points: [] as object[], Index: -1, SavedIndex: null as number | null },
      CollaborativeEditing: {
        m_aChanges: [] as Array<{ Apply_Data(): void }>,
        Apply_OtherChanges() {
          for (const change of this.m_aChanges) change.Apply_Data();
          this.m_aChanges = [];
        },
      },
    };
    const { History: history, CollaborativeEditing: together } = doc;
    keepRelayOrder({ AscDFH: { CChangesBaseProperty: Property } } as never, doc as never);
    return {
      field,
      fill: (value: string) => {
        const change = new Property(field, value);
        change.Redo();
        history.Points.push({ Items: [{ Data: change }] });
        history.Index += 1;
      },
      undo: (value: string) => {
        field.value = value;
        history.Index -= 1;
      },
      send: () => {
        history.SavedIndex = history.Index;
      },
      typeInto: (value: string) => {
        doc.activeForm = field;
        field.value = value;
      },
      receive: (value: string) => {
        together.m_aChanges.push({ Apply_Data: () => new Property(field, value).Redo() });
        together.Apply_OtherChanges();
      },
    };
  };

  it("keeps the own value over someone else's until it is sent, then takes theirs", () => {
    const { field, fill, send, receive } = engine();
    fill("Anna");
    receive("Ben");
    expect(field.value).toBe("Anna");
    send();
    receive("Berta");
    expect(field.value).toBe("Berta");
  });

  it("does not bring back what has been undone before it was sent", () => {
    const { field, fill, undo, receive } = engine();
    fill("Anna");
    undo("");
    receive("Ben");
    expect(field.value).toBe("Ben");
  });

  it("does not set a value again over what is being typed into its field", () => {
    const { field, fill, typeInto, receive } = engine();
    fill("Anna");
    typeInto("Anna Berger");
    // Das Fremde ersetzt es noch selbst (#514); der eigene alte Wert soll nicht dazukommen.
    receive("Ben");
    expect(field.value).toBe("Ben");
  });

  it("keeps the own text of a text box on the page too", () => {
    const { field, fill, receive } = engine({ IsFreeText: () => true });
    fill("Anna");
    receive("Ben");
    expect(field.value).toBe("Anna");
  });

  it("leaves everything else to the engine", () => {
    const { field, fill, receive } = engine({ IsForm: () => false, IsFreeText: () => false });
    fill("Anna");
    receive("Ben");
    expect(field.value).toBe("Ben");
  });
});

describe("keepOneOptionChecked", () => {
  it("checks an option by its export value and unchecks the others, but not when it comes unchecked", () => {
    class Option {
      checked = false;
      readonly group: Option[];
      constructor(group: Option[]) {
        this.group = group;
        group.push(this);
      }
      GetExportValue() {
        return String(this.group.indexOf(this) + 1);
      }
      SetChecked(isChecked: boolean) {
        this.checked = isChecked;
      }
      IsChecked() {
        return this.checked;
      }
      /** Wie die Engine: Eine Zahl gilt als Stelle in der Liste, auch wenn sie der Exportwert ist. */
      private_SetValue(value: unknown) {
        this.checked = String(Number(value) + 1) === this.GetExportValue();
      }
      Commit2() {
        for (const other of this.group) if (other !== this) other.checked = false;
      }
    }
    keepOneOptionChecked({ AscPDF: { CBaseCheckBoxField: Option } } as never);
    const group: Option[] = [];
    const [one, two] = [new Option(group), new Option(group)];
    one.private_SetValue("1");
    expect(group.map((option) => option.checked)).toEqual([true, false]);
    two.private_SetValue("2");
    expect(group.map((option) => option.checked)).toEqual([false, true]);
    one.private_SetValue("Off");
    expect(group.map((option) => option.checked)).toEqual([false, true]);
  });
});
