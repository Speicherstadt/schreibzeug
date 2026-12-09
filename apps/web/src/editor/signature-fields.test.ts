import { describe, expect, it } from "vitest";
import { FIELD_HEIGHT, FIELD_WIDTH, fieldAt, moveField } from "./signature-fields";

describe("fields on a page", () => {
  it("are placed with their middle where the page was clicked", () => {
    // A4 hochkant (595 × 842): Seitenverhältnis 0,7067; Höhe 0,07 · 0,7067 = 0,04947 der Seite.
    const field = fieldAt(1, { x: 0.5, y: 0.5 }, 595 / 842);
    expect(field).toEqual({ page: 1, x: 0.35, y: 0.47527, width: FIELD_WIDTH, height: 0.04947 });
  });

  it("keep the same shape on a page lying sideways: flatter as a share of its height", () => {
    const field = fieldAt(0, { x: 0.5, y: 0.5 }, 842 / 595);
    expect(field.height).toBeCloseTo(FIELD_HEIGHT * (842 / 595), 4);
  });

  it("stay whole on the page at its edges", () => {
    expect(fieldAt(0, { x: 0, y: 0 }, 1)).toMatchObject({ x: 0, y: 0 });
    const corner = fieldAt(0, { x: 1, y: 1 }, 1);
    expect(corner.x + corner.width).toBeCloseTo(1, 5);
    expect(corner.y + corner.height).toBeCloseTo(1, 5);
  });

  it("move, but not off the page", () => {
    const field = fieldAt(0, { x: 0.5, y: 0.5 }, 1);
    expect(moveField(field, 0.1, -0.1)).toMatchObject({ x: 0.45, y: 0.365 });
    expect(moveField(field, 5, 5)).toMatchObject({ x: 0.7, y: 0.93 });
    expect(moveField(field, -5, -5)).toMatchObject({ x: 0, y: 0 });
  });
});
