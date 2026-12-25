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
  const win = {
    AscCommon: { changestype_Drawing_Props: PROPS, changestype_Delete: DELETE },
    AscDFH: {
      historydescription_Pdf_FieldCommit: COMMIT,
      historydescription_Pdf_ClickCheckbox: CLICK,
      historydescription_Document_PasteHotKey: PASTE,
    },
  };
  /** Eine Engine; ihre beiden Prüfungen geben zurück, ob sie das Relay nicht fragen sollen. */
  const engine = ({ inForm, action = 0 }: { inForm: boolean | null; action?: number }) => {
    const doc = {
      activeForm: inForm === null ? null : { IsInForm: () => inForm },
      GetActionDescription: () => action,
      IsSelectionLocked: (_type: number, _data?: unknown, dontWait = false) => dontWait,
      EndSelectionLockCheck: (dontWait = false) => dontWait,
    };
    fillFormsWithoutWaiting(win as never, doc as never);
    return doc;
  };

  it("asks nobody for typing and deleting in an open field", () => {
    const doc = engine({ inForm: true });
    expect([PROPS, DELETE].map((type) => doc.IsSelectionLocked(type))).toEqual([true, true]);
  });

  it("still asks for a comment while a field is open, and without one for everything", () => {
    expect(engine({ inForm: true }).IsSelectionLocked(COMMENT)).toBe(false);
    for (const inForm of [false, null]) expect(engine({ inForm }).IsSelectionLocked(PROPS)).toBe(false);
  });

  it("asks nobody when a field is left or a box is clicked, nor for pasting into a field", () => {
    const asksNobody = (action: number) => engine({ inForm: null, action }).EndSelectionLockCheck();
    expect([COMMIT, CLICK, PASTE].map(asksNobody)).toEqual([true, true, false]);
    expect(engine({ inForm: true, action: PASTE }).EndSelectionLockCheck()).toBe(true);
  });

  it("leaves it at that where the engine itself does not ask", () => {
    const doc = engine({ inForm: null, action: PASTE });
    expect(doc.IsSelectionLocked(COMMENT, null, true)).toBe(true);
    expect(doc.EndSelectionLockCheck(true)).toBe(true);
  });
});

describe("keepRelayOrder", () => {
  const [SHOWN, COMMITTED, COMMITTED_CHOICE] = [1, 2, 3];
  class Property {
    constructor(
      readonly Class: { value: string; committed: string; IsForm(): boolean },
      readonly value: string,
      readonly Type = SHOWN,
    ) {}
    Redo() {
      this.Class[this.Type === SHOWN ? "value" : "committed"] = this.value;
    }
  }

  /**
   * Ein Feld und eine Engine, die Fremdes einspielt wie common/CollaborativeEditingBase.js; mit `merges` lässt
   * sie weg, was dieselbe Eigenschaft ändert wie ein Schritt in ihrem Verlauf (private_AddOverallChange).
   */
  const engine = ({ isForm = true, isTyping = true, merges = false } = {}) => {
    const field = {
      value: "",
      committed: "",
      needsCommit: isTyping,
      IsForm: () => isForm,
      IsNeedCommit: () => field.needsCommit,
      SetNeedCommit: (isNeeded: boolean) => {
        field.needsCommit = isNeeded;
      },
    };
    const win = {
      AscDFH: {
        CChangesBaseProperty: Property,
        historyitem_Pdf_Form_Parent_Value: COMMITTED,
        historyitem_Pdf_List_Form_Parent_Cur_Idxs: COMMITTED_CHOICE,
      },
    };
    const doc = {
      activeForm: null as object | null,
      History: {
        Points: [] as object[],
        Index: -1,
        SavedIndex: null as number | null,
        Clear_Redo() {
          this.Points.length = this.Index + 1;
        },
      },
      CollaborativeEditing: {
        m_aChanges: [] as Array<{ Apply_Data(): void; isForeign?: boolean }>,
        Apply_OtherChanges() {
          const hasOwn = merges && doc.History.Points.length > 0;
          for (const change of this.m_aChanges) if (!hasOwn || !change.isForeign) change.Apply_Data();
          this.m_aChanges = [];
        },
      },
    };
    const { History: history, CollaborativeEditing: together } = doc;
    keepRelayOrder(win as never, doc as never);
    const record = (...changes: object[]) => {
      history.Points.push({ Items: changes.map((change) => ({ Data: change })) });
      history.Index += 1;
    };
    return {
      field,
      record,
      /** Der gezeigte Text und der übernommene Wert, wie die Engine sie beim Verlassen setzt. */
      fill: (value: string) => {
        const changes = [new Property(field, value), new Property(field, value, COMMITTED)];
        for (const change of changes) change.Redo();
        record(...changes);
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
      receive: (value: string, andThen?: () => void) => {
        for (const type of [SHOWN, COMMITTED]) {
          const change = new Property(field, value, type);
          together.m_aChanges.push({ Apply_Data: () => change.Redo(), isForeign: true });
        }
        if (andThen) together.m_aChanges.push({ Apply_Data: andThen, isForeign: true });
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

  it("takes someone else's value although the engine still counts what has been undone as its own", () => {
    const { field, fill, undo, receive } = engine({ merges: true });
    fill("Anna");
    undo("");
    receive("Ben");
    expect(field.value).toBe("Ben");
  });

  it("keeps the own value in an open field nobody has typed into again", () => {
    const { field, fill, typeInto, receive } = engine({ isTyping: false });
    fill("Anna");
    typeInto("Anna");
    receive("Ben");
    expect(field.value).toBe("Anna");
  });

  it("does not set a value again over what is being typed into its field", () => {
    const { field, fill, typeInto, receive } = engine();
    fill("Anna");
    typeInto("Anna Berger");
    // Das Fremde ersetzt es noch selbst (#514); der eigene alte Wert soll nicht dazukommen.
    receive("Ben");
    expect(field.value).toBe("Ben");
    // Der übernommene Wert ist trotzdem der eigene: Escape holt ihn zurück.
    expect(field.committed).toBe("Anna");
  });

  it("still commits an open field when it is left although someone else's choice came into it", () => {
    const { field, fill, typeInto, receive } = engine();
    fill("Ulm");
    typeInto("Ulmer");
    // Eine fremde Auswahl gilt im Kombifeld als übernommen (pdf/src/forms/combobox.js SetCurIdxs).
    receive("Bonn", () => field.SetNeedCommit(false));
    expect(field.IsNeedCommit()).toBe(true);
  });

  it("does not make an open field commit that nobody has typed into", () => {
    const { field, typeInto, receive } = engine({ isTyping: false });
    typeInto("Kiel");
    receive("Bonn");
    expect(field.IsNeedCommit()).toBe(false);
  });

  it("repeats values only, not what adds or removes something in a form field", () => {
    const { field, record, receive } = engine();
    const added: string[] = [];
    record({ Class: field, Redo: () => added.push("Option") });
    receive("Ben");
    expect(added).toEqual([]);
  });

  it("keeps the own choice of a combo box someone is typing into, not only its value", () => {
    const { field, record, typeInto, receive } = engine();
    field.committed = "2";
    record(new Property(field, "2", COMMITTED_CHOICE));
    typeInto("Ulmer");
    receive("1");
    expect(field.committed).toBe("2");
  });

  it("leaves everything but form fields to the engine", () => {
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
