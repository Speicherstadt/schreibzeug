import { expect, it } from "vitest";
import {
  drawCloudsWithRepeatedPoints,
  readCloudsWithoutStrength,
  readShapesWithoutPoints,
} from "../src/pdf-shapes";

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

it("reads the shapes of an appended PDF onto its pages", () => {
  const firstPages: unknown[] = [];
  const prototype = {
    private_AddAnnotsByInfo: (_infos: never[], firstPage?: number) => firstPages.push(firstPage),
  };
  readShapesWithoutPoints({ AscPDF: { CPDFDoc: { prototype }, ANNOTATIONS_TYPES: TYPES } } as never);
  prototype.private_AddAnnotsByInfo([], 3);
  expect(firstPages).toEqual([3]);
});

it("draws a cloudy border without repeated points, and none through less than two", () => {
  const [a, b, c] = [
    { x: 1, y: 1 },
    { x: 1, y: 2 },
    { x: 3, y: 2 },
  ];
  type Points = Array<typeof a>;
  const drawn: unknown[] = [];
  const AscPDF = {
    generateCloudyGeometry: (points: Points | undefined, ...rest: unknown[]) => {
      drawn.push([points, ...rest]);
      return "cloud";
    },
  };
  class Geometry {}
  drawCloudsWithRepeatedPoints({ AscPDF, AscFormat: { Geometry } } as never);
  const draw = AscPDF.generateCloudyGeometry;
  for (const points of [[], [a], [a, a, { ...a }]]) expect(draw(points)).toBeInstanceOf(Geometry);
  expect(drawn).toEqual([]);
  for (const points of [[a, a, b, b, c], [a, b, c, a], [a, a, b], undefined])
    expect(draw(points, "frame", 1)).toBe("cloud");
  expect(drawn).toEqual([
    [[a, b, c], "frame", 1],
    [[a, b, c, a], "frame", 1],
    [[a, b], "frame", 1],
    [undefined, "frame", 1],
  ]);
});

it("reads a cloudy border without a strength, or with hardly any, as a weak one", () => {
  const read: Array<{ BE?: object }> = [];
  const prototype = {
    private_AddAnnotsByInfo: (infos: typeof read, _firstPage: number) => {
      read.push(...infos);
    },
  };
  readCloudsWithoutStrength({ AscPDF: { CPDFDoc: { prototype } } } as never);
  const borders = [
    { S: 1 },
    { S: 1, I: 0 },
    { S: 1, I: 1e-9 },
    { S: 1, I: 0.5 },
    { S: 1, I: 2 },
    { S: 0, I: 0 },
  ];
  prototype.private_AddAnnotsByInfo([...borders.map((BE) => ({ BE })), {}], 0);
  expect(read.map(({ BE }) => BE)).toEqual([
    { S: 1, I: 0.5 },
    { S: 1, I: 0.5 },
    { S: 1, I: 0.5 },
    { S: 1, I: 0.5 },
    { S: 1, I: 2 },
    { S: 0, I: 0 },
    undefined,
  ]);
});
