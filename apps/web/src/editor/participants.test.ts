import { describe, expect, it } from "vitest";
import { circlesFor } from "./participants";

describe("circlesFor", () => {
  it("shows everyone up to the limit", () => {
    expect(circlesFor(1, 4)).toEqual({ shown: 1, more: 0 });
    expect(circlesFor(4, 4)).toEqual({ shown: 4, more: 0 });
  });

  it("from one more on, the last place says how many more there are", () => {
    // Five people: three circles and "+2", in the four places there are.
    expect(circlesFor(5, 4)).toEqual({ shown: 3, more: 2 });
    expect(circlesFor(9, 4)).toEqual({ shown: 3, more: 6 });
  });

  it("on a phone, with two places, one circle and the rest", () => {
    expect(circlesFor(2, 2)).toEqual({ shown: 2, more: 0 });
    expect(circlesFor(3, 2)).toEqual({ shown: 1, more: 2 });
  });
});
