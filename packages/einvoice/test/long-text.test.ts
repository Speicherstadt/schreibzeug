import { describe, expect, it } from "vitest";
import { draftFromDocument } from "../src";

/* Lange Wörter und Lücken, wie sie ein Dokument von Fremden enthalten kann. Der Dialog liest es im Hauptthread der Seite. */

const read = (text: string) =>
  draftFromDocument({ body: [{ type: "paragraph", text }], headers: [], footers: [] });

const LENGTH = 100_000;
const gap = " ".repeat(LENGTH);

describe("an invoice with a very long line", () => {
  it.each([
    ["a word", "a".repeat(LENGTH)],
    ["a gap", `a${gap}b`],
    // JavaScriptCore sucht anders, sobald eine Zeile ein Zeichen außerhalb von Latin-1 hat.
    ["a gap after a euro sign, below a due date", `zahlbar bis auf Weiteres\n1,00 €${gap}b`],
    ["a gap after the date's label", `Rechnungsdatum${gap}offen`],
    ["a gap after the date of service's label", `Leistungsdatum${gap}offen`],
    ["a gap after the VAT ID's label", `USt-IdNr.${gap}-`],
    ["a gap after the tax number's label", `Steuernummer${gap}offen`],
    ["a gap after the IBAN's label", `IBAN${gap}-`],
    ["a gap after the BIC's label", `BIC${gap}-`],
    ["digits in the heading", `Rechnung ${"1".repeat(LENGTH)}!`],
    ["digits in the line of the total", `Rechnungsbetrag ${"1".repeat(LENGTH)}`],
    ["a gap after the postcode", `Firma · 12345 a${gap}\u2028b`],
  ])("is read in linear time: %s", { timeout: 120_000 }, (_, text) => {
    const started = performance.now();
    read(text);
    // Linear sind es Millisekunden, quadratisch viele Sekunden.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("still gives what stands behind a long gap", () => {
    const text = [
      `Firma GmbH${gap}·${gap}Weg 1${gap}·${gap}77815${gap}Bühl`,
      `Rechnungsdatum${gap}:${gap}23.10.2026`,
      `IBAN${gap}:${gap}DE12 5001 0517 0648 4898 90`,
      `${"a".repeat(1_000)}@example.org`,
      `Rechnungsbetrag${gap}2.000,00 €`,
    ].join("\n");
    const { draft, statedTotal } = read(text);
    expect(draft).toMatchObject({
      issueDate: "2026-10-23",
      seller: {
        name: "Firma GmbH",
        street: "Weg 1",
        postcode: "77815",
        city: "Bühl",
        iban: "DE12 5001 0517 0648 4898 90",
        email: `${"a".repeat(1_000)}@example.org`,
      },
    });
    expect(statedTotal).toBe(200_000);
  });

  it("does not take a number without cents behind the total for it", () => {
    expect(read("Rechnungsbetrag 1.190,00 €, zahlbar in 30 Tagen").statedTotal).toBe(119_000);
  });

  it("keeps the sign of the total", () => {
    expect(read("Rechnungsbetrag 2026: -1.190,00 €").statedTotal).toBe(-119_000);
  });
});
