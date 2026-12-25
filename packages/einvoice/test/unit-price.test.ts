import { describe, expect, it } from "vitest";
import { draftFromDocument, facturXml, totalsOf } from "../src";
import { sampleDraft } from "./sample-draft";

/** Der Einzelpreis einer Zeile ohne Preis, nur mit Menge und Gesamtbetrag. */
const priceFrom = (quantity: string, total: string) => {
  const rows = [
    ["Beschreibung", "Menge", "Einzelpreis", "Gesamt"],
    ["Flyer", quantity, "", total],
  ];
  const { lines } = draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] }).draft;
  return lines[0]?.unitPrice;
};

describe("a unit price in millionths", () => {
  // 20 / 3 = 6,6666666… → 6,666667; eine Rückgabe mit negativer Menge hat denselben Preis.
  it.each([
    ["3", "20,00 €", 6_666_667],
    ["-3", "-20,00 €", 6_666_667],
    ["3", "-20,00 €", -6_666_667],
    ["0", "5,00 €", undefined],
  ])("comes from %s for %s, rounded to six decimals", (quantity, total, price) => {
    expect(priceFrom(quantity, total)).toBe(price);
  });

  it("rounds the half cent of a returned item away from zero, as that of a sold one", () => {
    // 3 × 0,335 = 1,005
    const line = { description: "x", unit: "H87" as const, unitPrice: 335_000, taxRate: 1900 };
    const lines = [
      { ...line, quantity: 3_000_000 },
      { ...line, quantity: -3_000_000 },
    ];
    expect(totalsOf({ taxMode: "regular", lines }).lines).toEqual([101, -101]);
  });

  it("is written with all six decimals, as is the quantity", () => {
    const draft = sampleDraft();
    const lines = draft.lines.slice(0, 1).map((line) => ({ ...line, quantity: 333_333, unitPrice: 123_456 }));
    const xml = facturXml({ ...draft, lines });
    expect(xml).toContain("<ram:ChargeAmount>0.123456</ram:ChargeAmount>");
    expect(xml).toMatch(/<ram:BilledQuantity[^>]*>0\.333333</);
  });
});
