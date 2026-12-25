import { describe, expect, it } from "vitest";
import { skipBoundsWithoutPlace } from "../src/pdf-selection";

const BOUNDS = { minX: 1, minY: 2, maxX: 3, maxY: 4, pageIndex: 0 };

/** Die Auswahl der Engine; wie sie rechnet sie nur mit Objekten, die eine Matrix haben. */
const selectionOf = (places: Array<{ transform?: object }>) => {
  const selection = {
    selection: { textSelection: null },
    selectedObjects: places.map((place) => ({ ...place, IsForm: () => false })),
    getSelectedObjectsBounds(inText?: boolean) {
      if (this.selectedObjects.some(({ transform }) => !transform)) throw new TypeError("TransformPointX");
      return this.selectedObjects.length > 0 ? { ...BOUNDS, inText } : null;
    },
  };
  skipBoundsWithoutPlace(selection);
  return selection;
};

describe("skipBoundsWithoutPlace", () => {
  it("answers nothing for a form field or a note, which have no place of their own", () => {
    expect(selectionOf([{}]).getSelectedObjectsBounds(true)).toBeNull();
    expect(selectionOf([{ transform: {} }, {}]).getSelectedObjectsBounds()).toBeNull();
  });

  it("leaves shapes and an empty selection to the engine", () => {
    expect(selectionOf([{ transform: {} }]).getSelectedObjectsBounds(true)).toEqual({
      ...BOUNDS,
      inText: true,
    });
    expect(selectionOf([]).getSelectedObjectsBounds()).toBeNull();
  });
});
