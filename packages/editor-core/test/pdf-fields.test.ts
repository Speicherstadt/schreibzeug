import { describe, expect, it } from "vitest";
import { selectFieldAfterTab } from "../src/pdf-fields";

const TYPES = { text: 1, combobox: 2 };
const CHECKBOX = 3;

/** Geht mit Tab in ein Feld dieser Art; `selected` heißt, es war schon ausgewählt, `stays`, dass keins folgt. */
const tab = (key: "SelectNextForm" | "SelectPrevForm", type: number | null, selected = false) => {
  const field = type === null ? null : { GetType: () => type, GetPage: () => 4 };
  const steps: unknown[] = [];
  const controller = {
    selection: { textSelection: selected ? field : null },
    selectObject: (object: unknown, page: number) => steps.push(["select", object === field, page]),
  };
  const prototype = {
    activeForm: null as typeof field,
    GetController: () => controller,
    SelectNextForm() {
      steps.push("next");
      this.activeForm = field;
    },
    SelectPrevForm() {
      steps.push("previous");
      this.activeForm = field;
    },
  };
  selectFieldAfterTab({ AscPDF: { CPDFDoc: { prototype }, FIELD_TYPES: TYPES } } as never);
  Object.create(prototype)[key]();
  return { steps, isTarget: field !== null && controller.selection.textSelection === field };
};

describe("selectFieldAfterTab", () => {
  it("selects a field to type into as a click does, forwards and backwards", () => {
    const selected = ["select", true, 4];
    expect(tab("SelectNextForm", TYPES.text)).toEqual({ steps: ["next", selected], isTarget: true });
    expect(tab("SelectPrevForm", TYPES.combobox)).toEqual({ steps: ["previous", selected], isTarget: true });
  });

  it("leaves a field alone that is selected already", () => {
    expect(tab("SelectNextForm", TYPES.text, true)).toEqual({ steps: ["next"], isTarget: true });
  });

  it("leaves other fields to the engine, and a form without one to go to", () => {
    expect(tab("SelectNextForm", CHECKBOX)).toEqual({ steps: ["next"], isTarget: false });
    expect(tab("SelectNextForm", null)).toEqual({ steps: ["next"], isTarget: false });
  });
});
