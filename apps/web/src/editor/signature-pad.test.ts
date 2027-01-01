import { describe, expect, it } from "vitest";
import { padPoint } from "./signature-dialog";

/** Die Punkte eines verkleinert gezeigten Unterschriftenfelds. */

describe("a point on the signature pad", () => {
  it("is where the pointer is, in the pad's own 440 × 160 pixels", () => {
    expect(padPoint({ x: 120, y: 90 }, { left: 20, top: 50, width: 440, height: 160 })).toEqual({
      x: 100,
      y: 40,
    });
  });

  it("is scaled back alike in both directions when the pad is shown smaller, as on a phone", () => {
    // 310 px breit statt 440, im selben Verhältnis also 112,7 px hoch: Ein Quadrat bleibt ein Quadrat.
    const box = { left: 20, top: 50, width: 310, height: (310 * 160) / 440 };
    const corner = padPoint({ x: 20 + 100, y: 50 + 100 }, box);
    expect(corner.x).toBeCloseTo(141.94, 2);
    expect(corner.y).toBeCloseTo(141.94, 2);
  });
});
