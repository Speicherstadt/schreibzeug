import { describe, expect, it } from "vitest";
import { endOf } from "./fit-height";

/** Fünf einzeilige Einträge zu 40 px, der erste endet bei 48. */
const entries = [48, 88, 128, 168, 208].map((bottom) => ({ bottom, cuts: [bottom - 20] }));

describe("endOf", () => {
  it("ends in the middle of the last entry there is room for", () => {
    expect(endOf(160, entries)).toBe(148);
    expect(endOf(147, entries)).toBe(108);
  });

  it("takes all the room when no other entry can be cut", () => {
    expect(endOf(60, entries)).toBe(60);
  });

  it("does not cut where not even one entry could be seen whole", () => {
    expect(endOf(55, entries)).toBeNull();
    expect(endOf(-20, entries)).toBeNull();
  });
});
