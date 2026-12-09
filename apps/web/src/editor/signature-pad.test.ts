import { describe, expect, it } from "vitest";
import { padPoint } from "./signature-dialog";

describe("a point on the signature pad", () => {
  it("is where the pointer is, in the pad's own 440 × 160 pixels", () => {
    expect(padPoint({ x: 120, y: 90 }, { left: 20, top: 50, width: 440, height: 160 })).toEqual({
      x: 100,
      y: 40,
    });
  });

  it("is scaled back when the pad is shown narrower, as on a phone", () => {
    // 310 px breit statt 440: Der Finger bei 211 px vom linken Rand liegt bei 211 · 440 / 310 ≈ 299,5.
    const point = padPoint({ x: 231, y: 130 }, { left: 20, top: 50, width: 310, height: 160 });
    expect(point.x).toBeCloseTo(299.48, 2);
    expect(point.y).toBe(80);
  });
});
