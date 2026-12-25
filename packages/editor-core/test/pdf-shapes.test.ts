import { expect, it } from "vitest";
import { readShapesWithoutPoints } from "../src/pdf-shapes";

const TYPES = { Polygon: 6, PolyLine: 7, Line: 3 };
const RECT = { x1: 72, y1: 82, x2: 240, y2: 142 };

/** Die Punkte, mit denen die Engine diese Form liest. */
const pointsOf = (type: number, Vertices?: number[]) => {
  const read: Array<{ Vertices?: number[] }> = [];
  const prototype = {
    private_AddAnnotsByInfo: (infos: typeof read, _firstPage?: number) => {
      read.push(...infos);
    },
  };
  readShapesWithoutPoints({ AscPDF: { CPDFDoc: { prototype }, ANNOTATIONS_TYPES: TYPES } } as never);
  prototype.private_AddAnnotsByInfo([{ type, rect: RECT, ...(Vertices && { Vertices }) } as never], 0);
  return read[0]?.Vertices;
};

it("gives a polygon or polyline without a whole point one at the corner of its frame", () => {
  for (const type of [TYPES.Polygon, TYPES.PolyLine])
    for (const points of [undefined, [], [80]]) expect(pointsOf(type, points)).toEqual([72, 82]);
});

it("leaves points alone that the engine can draw, and other shapes", () => {
  expect(pointsOf(TYPES.Polygon, [80, 90])).toEqual([80, 90]);
  expect(pointsOf(TYPES.PolyLine, [80, 90, 100])).toEqual([80, 90, 100]);
  expect(pointsOf(TYPES.Line)).toBeUndefined();
});
