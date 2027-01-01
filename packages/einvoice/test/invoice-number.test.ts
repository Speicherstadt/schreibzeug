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

  it.each([
    "Rechnungsnummer 4711",
    "Rechnungsnummer:4711",
    "Rechnungsnummer : 4711",
    "Rechnungs-Nummer\t:\t\t4711",
    "Rechnungs-Nr.:  4711",
    "Rechnungsnr4711",
  ])("may have a colon and spaces before it: %j", (text) => {
    expect(numberIn(text)).toBe("4711");
  });

  it.each(["Rechnungsnummer: : 4711", "Rechnungsnummer - 4711"])("follows nothing else: %j", (text) => {
    expect(numberIn(text)).toBe("");
  });

  it("is looked for quickly in a long gap", () => {
    // Zwischen anderen Zeilen und nach der des Absenders, damit nur die Rechnungsnummer hier gesucht wird.
    const others = Array.from({ length: 10 }, () => "Text");
    const gap = `Bitte die Rechnungsnummer${" ".repeat(50_000)}angeben`;
    const started = performance.now();
    expect(numberIn("Muster GmbH · Weg 1 · 12345 Ort", ...others, gap, ...others)).toBe("");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
