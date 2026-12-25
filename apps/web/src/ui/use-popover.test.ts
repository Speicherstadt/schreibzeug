import { describe, expect, it } from "vitest";
import { shiftIntoView } from "./use-popover";

describe("shiftIntoView", () => {
  it("leaves a menu that fits where it is", () => {
    expect(shiftIntoView(20, 200, { left: 0, right: 390 })).toBe(0);
  });

  it("moves a menu that would run past the right edge back inside, with a margin", () => {
    // 289..497 on a 390 px screen ends at 382.
    expect(shiftIntoView(289, 208, { left: 0, right: 390 })).toBe(-115);
  });

  it("does not push a menu wider than the window past the left edge", () => {
    expect(shiftIntoView(100, 500, { left: 0, right: 390 })).toBe(-92);
  });

  it("moves a menu that would run past the left edge back inside, with a margin", () => {
    // -2..224 on a 320 px screen starts at 8.
    expect(shiftIntoView(-2, 226, { left: 0, right: 320 })).toBe(10);
  });

  it("moves a menu out from behind what cuts it off on the left", () => {
    expect(shiftIntoView(200, 208, { left: 240, right: 768 })).toBe(48);
  });
});
