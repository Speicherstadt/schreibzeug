import { describe, expect, it } from "vitest";
import { reasonOf } from "./reason";

describe("reasonOf", () => {
  it.each([
    { from: "an error of the page", error: new TypeError("Kein Speicher"), reason: "Kein Speicher" },
    // Wie aus dem Frame der Engine: ein Fehler, der hier kein `instanceof Error` ist.
    {
      from: "an error of another frame",
      error: { name: "Error", message: "Kein Speicher" },
      reason: "Kein Speicher",
    },
    { from: "a thrown text", error: "Kein Speicher", reason: "Kein Speicher" },
    { from: "nothing", error: undefined, reason: "undefined" },
  ])("names the reason of $from", ({ error, reason }) => {
    expect(reasonOf(error)).toBe(reason);
  });
});
