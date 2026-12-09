import { describe, expect, it } from "vitest";
import { createThrottle } from "../src/signing/throttle";

describe("a throttle", () => {
  it("lets a key through as often as allowed in its window, then says when to try again", () => {
    const throttle = createThrottle({ limit: 2, windowMs: 60_000 });
    expect(throttle("a", 0)).toEqual({ allowed: true });
    expect(throttle("a", 10_000)).toEqual({ allowed: true });
    expect(throttle("a", 20_000)).toEqual({ allowed: false, retryAfter: 40 });
    expect(throttle("b", 20_000)).toEqual({ allowed: true });
    // Ein neues Fenster beginnt mit der ersten Anfrage nach dem alten.
    expect(throttle("a", 60_000)).toEqual({ allowed: true });
  });
});
