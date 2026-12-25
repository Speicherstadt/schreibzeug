import { describe, expect, it } from "vitest";
import { editFieldAfterTab } from "../src/pdf-fields";

const TYPES = { text: 1, combobox: 2 };
const CHECKBOX = 3;

/** Ein PDF, in dem dieses Feld aktiv ist; `target` hat ein Klick schon zum Textziel gemacht. */
const inField = (type: number | null, target: object | null = null, run = () => {}, at = "middle") => {
  // Eine leere Markierung an dieser Stelle; wie in der Engine steht die Schreibmarke bis dahin nirgends.
  let isMarked = true;
  const content = {
    IsCursorAtBegin: () => !isMarked && at === "start",
    IsCursorAtEnd: () => !isMarked && at === "end",
    IsSelectionEmpty: () => true,
    RemoveSelection: () => {
      isMarked = false;
    },
    getAllText: () => (at === "empty" ? "" : "Text"),
  };
  const field = type === null ? null : { GetType: () => type, GetDocContent: () => content };
  const selection = { textSelection: target };
  const steps: unknown[] = [];
  const step = (name: unknown) => {
    const { textSelection } = selection;
    steps.push([name, textSelection === field ? "field" : textSelection]);
    run();
    return true;
  };
  const doc = { activeForm: field, GetController: () => ({ selection }), Remove: step };
  const api = { getPDFDoc: () => doc, onKeyDown: ({ key }: { key: string }) => step(key) };
  editFieldAfterTab({ AscPDF: { FIELD_TYPES: TYPES } } as never, api as never);
  return { steps, doc, api, target: () => selection.textSelection };
};

describe("editFieldAfterTab", () => {
  it("makes the active field the target while it deletes or goes to the start or end, and only then", () => {
    for (const type of [TYPES.text, TYPES.combobox]) {
      const { steps, doc, api, target } = inField(type);
      doc.Remove(-1);
      expect(api.onKeyDown({ key: "Home" })).toBe(true);
      api.onKeyDown({ key: "End" });
      expect(steps).toEqual([
        [-1, "field"],
        ["Home", "field"],
        ["End", "field"],
      ]);
      expect(target()).toBeNull();
    }
  });

  it("leaves other keys without a target, so that typing asks for no lock", () => {
    const { steps, api } = inField(TYPES.text);
    for (const key of ["a", "Delete", "Tab"]) api.onKeyDown({ key });
    expect(steps).toEqual([
      ["a", null],
      ["Delete", null],
      ["Tab", null],
    ]);
  });

  it("takes the target back when the engine fails", () => {
    const { doc, target } = inField(TYPES.text, null, () => {
      throw new Error("failed");
    });
    expect(() => doc.Remove(1)).toThrow("failed");
    expect(target()).toBeNull();
  });

  it("deletes nothing where nothing stands, after Tab as after a click, which locked the editor", () => {
    for (const target of [null, { clicked: true }])
      for (const [at, direction] of [
        ["start", -1],
        ["end", 1],
      ] as const) {
        const { steps, doc } = inField(TYPES.text, target, undefined, at);
        doc.Remove(direction);
        expect(steps).toEqual([]);
        doc.Remove(-direction);
        expect(steps).toHaveLength(1);
      }
    // „Alles markieren“ nimmt auch in einem leeren Feld das Ende des Absatzes mit.
    const { steps, doc } = inField(TYPES.text, null, undefined, "empty");
    doc.Remove(-1);
    doc.Remove(1);
    expect(steps).toEqual([]);
  });

  it("leaves the target of a click alone, and fields without text", () => {
    const clicked = { clicked: true };
    const { steps, doc, target } = inField(TYPES.text, clicked);
    doc.Remove(1);
    expect(steps).toEqual([[1, clicked]]);
    expect(target()).toBe(clicked);

    const box = inField(CHECKBOX);
    box.doc.Remove(1);
    expect(box.steps).toEqual([[1, null]]);
  });
});
