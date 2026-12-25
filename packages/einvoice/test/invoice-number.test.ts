import { describe, expect, it } from "vitest";
import { draftFromDocument } from "../src";

const numberIn = (...texts: string[]) =>
  draftFromDocument({
    body: texts.map((text) => ({ type: "paragraph" as const, text })),
    headers: [],
    footers: [],
  }).draft.number;

describe("the invoice number", () => {
  it("is not a word and the number after it", () => {
    const please = "Bitte unter Angabe der Rechnungsnummer binnen 14 Tagen zahlen.";
    expect(numberIn(please)).toBe("");
    expect(numberIn("Rechnung 2026-17", please)).toBe("2026-17");
  });

  it("may start with a longer word", () => {
    expect(numberIn("Rechnungsnummer: RECHNUNG-2026-17")).toBe("RECHNUNG-2026-17");
  });
});
