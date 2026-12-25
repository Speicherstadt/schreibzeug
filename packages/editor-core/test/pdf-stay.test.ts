import { describe, expect, it } from "vitest";
import { isJustSaved, stayInField } from "../src/pdf-stay";

const TYPES = { text: 1, combobox: 2 };
const CHECKBOX = 3;
const ACTIONS = {
  historydescription_Pdf_AddComment: 1,
  historydescription_Document_ChangeComment: 2,
  historydescription_Pdf_RemoveComment: 3,
};
const TYPED = 9;

/** Ein PDF mit diesem aktiven Feld; `steps` hält fest, was die Engine tut. */
const openWith = (type: number | null) => {
  const steps: string[] = [];
  const content = {
    GetContentPosition: () => ["stelle"],
    SetContentPosition: ([place]: string[]) => steps.push(`Marke ${place}`),
    RecalculateCurPos: () => {},
  };
  const field = type && {
    GetType: () => type,
    GetDocContent: () => content,
    SetInForm: (isInForm: boolean) => steps.push(`im Feld ${isInForm}`),
    AddToRedraw: () => {},
  };
  const doc = {
    activeForm: field,
    SetLocalHistory: () => steps.push("Verlauf des Felds"),
    GetDrawingDocument: () => ({ TargetStart: () => steps.push("Marke blinkt") }),
    StartAction: (description: number) => steps.push(`Schritt ${description}`),
  };
  const changes = new Uint8Array([1]);
  const renderer = {
    Save: () => {
      doc.activeForm = null;
      steps.push("gespeichert");
      return changes;
    },
  };
  const api = {
    getPDFDoc: () => doc,
    getDocumentRenderer: () => renderer,
    Begin_CompositeInput: () => steps.push("Wort begonnen"),
  };
  stayInField({ AscPDF: { FIELD_TYPES: TYPES }, AscDFH: ACTIONS } as never, api as never);
  const save = () => {
    expect(renderer.Save()).toBe(changes);
    expect(doc.activeForm).toBe(field);
    return steps.splice(0);
  };
  return { api, doc, field, save, steps };
};

describe("stayInField", () => {
  it("goes back into a field with text after saving, to the same place", () => {
    for (const type of [TYPES.text, TYPES.combobox])
      expect(openWith(type).save()).toEqual(["gespeichert", "im Feld true", "Marke stelle", "Marke blinkt"]);
  });

  it("goes back to a check box without a cursor, and nowhere when no field was active", () => {
    expect(openWith(CHECKBOX).save()).toEqual(["gespeichert", "im Feld true"]);
    expect(openWith(null).save()).toEqual(["gespeichert"]);
  });

  it("writes into the history of the field again once someone types, also with an input method", () => {
    const { api, doc, field, save, steps } = openWith(TYPES.text);
    expect(isJustSaved(field as never)).toBe(false);
    save();
    expect(isJustSaved(field as never)).toBe(true);
    doc.StartAction(TYPED);
    doc.StartAction(TYPED);
    expect(steps.splice(0)).toEqual(["Verlauf des Felds", `Schritt ${TYPED}`, `Schritt ${TYPED}`]);
    expect(isJustSaved(field as never)).toBe(false);
    save();
    api.Begin_CompositeInput();
    expect(steps).toEqual(["Verlauf des Felds", "Wort begonnen"]);
  });

  it("keeps comments in the history of the document", () => {
    const { doc, field, save, steps } = openWith(TYPES.text);
    save();
    for (const action of Object.values(ACTIONS)) doc.StartAction(action);
    expect(steps).toEqual(["Schritt 1", "Schritt 2", "Schritt 3"]);
    expect(isJustSaved(field as never)).toBe(true);
  });
});
