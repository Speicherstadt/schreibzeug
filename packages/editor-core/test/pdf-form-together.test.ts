import { describe, expect, it } from "vitest";
import {
  commitOnlyChanges,
  fillFormsWithoutWaiting,
  keepOneOptionChecked,
  keepRelayOrder,
  uncheckEmptyChoice,
} from "../src/pdf-form-together";

describe("fillFormsWithoutWaiting", () => {
  const [PROPS, DELETE, COMMENT] = [1, 2, 3];
  const [COMMIT, CLICK, PASTE] = [10, 11, 12];
  type TextBox = { onMouseUp(): void };
  const win = (textBox: TextBox = { onMouseUp: () => {} }) => ({
    AscPDF: { CAnnotationFreeText: { prototype: textBox } },
    AscCommon: { changestype_Drawing_Props: PROPS, changestype_Delete: DELETE },
    AscDFH: {
      historydescription_Pdf_FieldCommit: COMMIT,
      historydescription_Pdf_ClickCheckbox: CLICK,
      historydescription_Document_PasteHotKey: PASTE,
    },
  });
  /** Eine Engine; ihre beiden Prüfungen geben zurück, ob sie das Relay nicht fragen sollen. */
  type Open = { inForm: boolean | null; inTextBox?: boolean; action?: number };
  const engine = ({ inForm, inTextBox, action = 0 }: Open, textBox?: TextBox) => {
    const isLocked = (...[, , , , dontWait = false]: [number, unknown?, unknown?, unknown?, boolean?]) =>
      dontWait;
    const doc = {
      activeForm: inForm === null ? null : { IsInForm: () => inForm },
      mouseDownAnnot:
        inTextBox === undefined ? null : { IsFreeText: () => true, IsInTextBox: () => inTextBox },
      GetActionDescription: () => action,
      Document_Is_SelectionLocked: isLocked,
      EndSelectionLockCheck: (dontWait = false) => dontWait,
    };
    fillFormsWithoutWaiting(win(textBox) as never, doc as never);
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

  it("asks nobody when a field is left or a box is clicked, nor for pasting into a field", () => {
    const asksNobody = (action: number) => engine({ inForm: null, action }).EndSelectionLockCheck();
    expect([COMMIT, CLICK, PASTE].map(asksNobody)).toEqual([true, true, false]);
    expect(engine({ inForm: true, action: PASTE }).EndSelectionLockCheck()).toBe(true);
  });

  it("asks nobody in a text box on the page either, only in one that is open or being opened", () => {
    const [open, selected] = [true, false].map((inTextBox) =>
      engine({ inForm: null, inTextBox, action: PASTE }),
    );
    expect(open?.Document_Is_SelectionLocked(PROPS)).toBe(true);
    expect(open?.EndSelectionLockCheck()).toBe(true);
    expect(selected?.Document_Is_SelectionLocked(PROPS)).toBe(false);
    const asked: boolean[] = [];
    const textBox: TextBox = { onMouseUp: () => asked.push(doc.Document_Is_SelectionLocked(PROPS)) };
    const doc = engine({ inForm: null, inTextBox: false }, textBox);
    textBox.onMouseUp();
    expect(asked).toEqual([true]);
    expect(doc.Document_Is_SelectionLocked(PROPS)).toBe(false);
  });

  it("leaves it at that where the engine itself does not ask", () => {
    const doc = engine({ inForm: null, action: PASTE });
    expect(doc.Document_Is_SelectionLocked(COMMENT, null, undefined, undefined, true)).toBe(true);
    expect(doc.EndSelectionLockCheck(true)).toBe(true);
  });
});

describe("keepRelayOrder", () => {
  class Property {
    constructor(
      readonly Class: { value: string; IsForm(): boolean; IsFreeText(): boolean },
      readonly value: string,
    ) {}
    Redo() {
      this.Class.value = this.value;
    }
  }

  /** Ein Feld und eine Engine, die Fremdes einspielt wie common/CollaborativeEditingBase.js. */
  const engine = ({ isForm = true, isTextBox = false } = {}) => {
    const field = { value: "", IsForm: () => isForm, IsFreeText: () => isTextBox };
    const doc = {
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
    const record = (change: object) => {
      history.Points.push({ Items: [{ Data: change }] });
      history.Index += 1;
    };
    return {
      field,
      record,
      fill: (value: string) => {
        const change = new Property(field, value);
        change.Redo();
        record(change);
      },
      undo: (value: string) => {
        field.value = value;
        history.Index -= 1;
      },
      send: () => {
        history.SavedIndex = history.Index;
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

  it("repeats values only, not what adds or removes something in a form field", () => {
    const { field, record, receive } = engine();
    const added: string[] = [];
    record({ Class: field, Redo: () => added.push("Option") });
    receive("Ben");
    expect(added).toEqual([]);
  });

  it("keeps the own text of a text box on the page as well", () => {
    const { field, fill, receive } = engine({ isForm: false, isTextBox: true });
    fill("Anna");
    receive("Ben");
    expect(field.value).toBe("Anna");
  });

  it("leaves everything else to the engine", () => {
    const { field, fill, receive } = engine({ isForm: false });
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

  it("does not go through a box that occurs many times once for every one of its changes", () => {
    const seen = { compared: 0 };
    const group: Box[] = [];
    class Box {
      checked = false;
      GetExportValue = () => "Yes";
      IsChecked = () => this.checked;
      SetChecked(isChecked: boolean) {
        this.checked = isChecked;
      }
      private_SetValue(value: unknown) {
        this.checked = value === "Yes";
      }
      /** Wie die Engine: Kästchen mit demselben Wert ziehen mit (pdf/src/forms/checkbox.js). */
      Commit2() {
        for (const other of group) {
          seen.compared += 1;
          other.checked = this.checked;
        }
      }
    }
    keepOneOptionChecked({ AscPDF: { CBaseCheckBoxField: Box } } as never);
    group.push(...Array.from({ length: 300 }, () => new Box()));
    // Ein Klick sendet eine Änderung für jedes davon.
    for (const box of group) box.private_SetValue("Yes");
    expect(group.every((box) => box.checked)).toBe(true);
    expect(seen.compared).toBeLessThanOrEqual(group.length);
  });
});

describe("uncheckEmptyChoice", () => {
  it("unchecks every option when the choice becomes empty, and only then", () => {
    const COMMITTED = 1;
    class Choice {
      readonly Class: object;
      constructor(field: object) {
        this.Class = field;
      }
      private_SetValue(_value: unknown) {}
    }
    uncheckEmptyChoice({
      AscDFH: { historyitem_Pdf_Form_Parent_Value: COMMITTED, changesFactory: { [COMMITTED]: Choice } },
    } as never);
    const option = {
      checked: true,
      SetChecked(isChecked: boolean) {
        this.checked = isChecked;
      },
    };
    // Auch ein Textfeld kann „Off“ enthalten; es hat kein Kreuz.
    const change = new Choice({ GetAllWidgets: () => [option, {}] });
    change.private_SetValue("nein");
    expect(option.checked).toBe(true);
    change.private_SetValue("Off");
    expect(option.checked).toBe(false);
  });
});

describe("commitOnlyChanges", () => {
  it("commits a text field only if its value has changed", () => {
    class Field {
      shown = "Kiel";
      commits = 0;
      needsCommit = true;
      GetValue() {
        return this.shown;
      }
      committed: string | undefined = "Kiel";
      GetParentValue() {
        return this.committed;
      }
      SetNeedCommit(isNeeded: boolean) {
        this.needsCommit = isNeeded;
      }
      Commit() {
        this.commits += 1;
      }
    }
    commitOnlyChanges({ AscPDF: { CTextField: Field } } as never);
    const field = new Field();
    field.Commit();
    expect([field.commits, field.needsCommit]).toEqual([0, false]);
    field.shown = "Lübeck";
    field.Commit();
    expect(field.commits).toBe(1);
    // Ein Feld, das noch nie ausgefüllt war, hat keinen Wert, und getippt und wieder gelöscht ist darin nichts.
    Object.assign(field, { shown: "", committed: undefined });
    field.Commit();
    expect(field.commits).toBe(1);
  });
});
