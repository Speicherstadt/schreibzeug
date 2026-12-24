import { describe, expect, it } from "vitest";
import { skipBoundsOfFields } from "../src/pdf-selection";

const BOUNDS = { minX: 1, minY: 2, maxX: 3, maxY: 4, pageIndex: 0 };

/** Die Auswahl der Engine; wie sie rechnet sie nur mit Objekten, die eine Matrix haben. */
const selectionOf = (selectedObjects: Array<{ transform?: object }>) => {
  const selection = {
    selectedObjects,
    getSelectedObjectsBounds(inText?: boolean) {
      if (this.selectedObjects.some(({ transform }) => !transform)) throw new TypeError("TransformPointX");
      return this.selectedObjects.length > 0 ? { ...BOUNDS, inText } : null;
    },
  };
  skipBoundsOfFields(selection);
  return selection;
};

describe("skipBoundsOfFields", () => {
  it("answers nothing for a form field, which has no place of its own", () => {
    expect(selectionOf([{}]).getSelectedObjectsBounds(true)).toBeNull();
  });

  it("leaves notes, shapes and an empty selection to the engine", () => {
    expect(selectionOf([{ transform: {} }]).getSelectedObjectsBounds(true)).toEqual({
      ...BOUNDS,
      inText: true,
    });
    expect(selectionOf([]).getSelectedObjectsBounds()).toBeNull();
  });
});
