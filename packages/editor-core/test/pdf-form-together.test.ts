import { describe, expect, it } from "vitest";
import { fillFormsWithoutWaiting, keepOneOptionChecked, keepRelayOrder } from "../src/pdf-form-together";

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
  class Property {
    constructor(
      readonly Class: { value: string; IsForm(): boolean },
      readonly value: string,
    ) {}
    Redo() {
      this.Class.value = this.value;
    }
  }

  /** Ein Feld und eine Engine, die Fremdes einspielt wie common/CollaborativeEditingBase.js. */
  const engine = ({ isForm = true } = {}) => {
    const field = { value: "", IsForm: () => isForm };
    const History = { Points: [] as object[], Index: -1, SavedIndex: null as number | null };
    const together = {
      m_aChanges: [] as Array<{ Apply_Data(): void }>,
      CoHistory: { AddOwnChanges: () => {} },
      Apply_OtherChanges() {
        for (const change of this.m_aChanges) change.Apply_Data();
        this.m_aChanges = [];
      },
    };
    const api = {
      getPDFDoc: () => ({ CollaborativeEditing: together, History }),
      CoAuthoringApi: { callback_OnUnSaveLock: () => {} },
    };
    keepRelayOrder({ AscDFH: { CChangesBaseProperty: Property } } as never, api as never);
    return {
      field,
      fill: (value: string) => {
        const change = new Property(field, value);
        change.Redo();
        History.Points.push({ Items: [{ Data: change }] });
        History.Index += 1;
      },
      undo: (value: string) => {
        field.value = value;
        History.Index -= 1;
      },
      send: () => {
        const own = (History.Points as Array<{ Items: Array<{ Data: unknown }> }>)
          .slice((History.SavedIndex ?? -1) + 1)
          .flatMap(({ Items }) => Items.map(({ Data }) => Data));
        History.SavedIndex = History.Index;
        together.CoHistory.AddOwnChanges(...([own, null] as never as []));
      },
      confirm: () => api.CoAuthoringApi.callback_OnUnSaveLock(),
      receive: (value: string) =>
        together.m_aChanges.push({ Apply_Data: () => new Property(field, value).Redo() }),
      apply: () => together.Apply_OtherChanges(),
    };
  };

  it("keeps the own value while it is on its way, sent or not", () => {
    const { field, fill, send, receive, apply } = engine();
    fill("Anna");
    receive("Ben");
    apply();
    expect(field.value).toBe("Anna");
    send();
    receive("Berta");
    apply();
    expect(field.value).toBe("Anna");
  });

  it("keeps the own value over one that came before the confirmation and is applied after it", () => {
    const { field, fill, send, confirm, receive, apply } = engine();
    fill("Anna");
    send();
    receive("Ben");
    confirm();
    apply();
    expect(field.value).toBe("Anna");
  });

  it("takes a value that comes after the confirmation, also together with an earlier one", () => {
    const { field, fill, send, confirm, receive, apply } = engine();
    fill("Anna");
    send();
    receive("Ben");
    confirm();
    receive("Berta");
    apply();
    expect(field.value).toBe("Berta");
  });

  it("does not bring back what has been undone before it was sent", () => {
    const { field, fill, undo, receive, apply } = engine();
    fill("Anna");
    undo("");
    receive("Ben");
    apply();
    expect(field.value).toBe("Ben");
  });

  it("leaves everything but form fields to the engine", () => {
    const { field, fill, receive, apply } = engine({ isForm: false });
    fill("Anna");
    receive("Ben");
    apply();
    expect(field.value).toBe("Ben");
  });
});

describe("keepOneOptionChecked", () => {
  it("unchecks the others of a choice when an option comes checked, not when it comes unchecked", () => {
    class Option {
      checked = false;
      readonly group: Option[];
      constructor(group: Option[]) {
        this.group = group;
        group.push(this);
      }
      IsChecked() {
        return this.checked;
      }
      private_SetValue(value: unknown) {
        this.checked = value !== "Off";
      }
      Commit2() {
        for (const other of this.group) if (other !== this) other.checked = false;
      }
    }
    keepOneOptionChecked({ AscPDF: { CBaseCheckBoxField: Option } } as never);
    const group: Option[] = [];
    const [one, two] = [new Option(group), new Option(group)];
    one.private_SetValue("eins");
    two.private_SetValue("zwei");
    expect(group.map((option) => option.checked)).toEqual([false, true]);
    one.private_SetValue("Off");
    expect(group.map((option) => option.checked)).toEqual([false, true]);
  });
});
