import { describe, expect, it } from "vitest";
import { draftFromDocument } from "../src";

/** Die Steuersätze der Positionen dieser Tabelle, darunter stehen diese Zeilen. */
const ratesIn = (rows: string[][], ...texts: string[]) => {
  const body = [
    { type: "table" as const, rows },
    ...texts.map((text) => ({ type: "paragraph" as const, text })),
  ];
  return draftFromDocument({ body, headers: [], footers: [] }).draft.lines.map(({ taxRate }) => taxRate);
};

describe("the column with the VAT rate", () => {
  it.each(["Umsatzsteuer", "Steuer (Umsatz)", "Zusatzsteuer", "Ersatz MwSt."])(
    "takes no amounts under %j for a rate",
    (header) => {
      const rows = [
        ["Beschreibung", "Menge", "Einzelpreis", header, "Gesamt"],
        ["Scanner", "1", "200,00", "38,00", "238,00"],
        ["Kabel", "1", "50,00", "9,50", "59,50"],
      ];
      expect(ratesIn(rows, "Umsatzsteuer 19 %")).toEqual([1900, 1900]);
    },
  );

  it.each([
    "Umsatzsteuersatz",
    "Umsatzsteuer-Satz",
    "MwSt.-Satz",
    "MwSt Satz",
    "Satz USt",
    "Umsatzsteuer %",
    "MwSt.-Prozentsatz",
    "USt (Satz)",
    "MwSt.-\nSatz",
    "Umsatzsteuer-\nsatz",
  ])("reads a number under %j", (header) => {
    const rows = [
      ["Beschreibung", "Menge", "Einzelpreis", header],
      ["Buch", "1", "50,00", "7"],
    ];
    expect(ratesIn(rows)).toEqual([700]);
  });

  it.each(["Stundensatz (zzgl. MwSt.)", "Stundensatz zzgl. USt", "Tagessatz inkl. MwSt."])(
    "takes no price under %j for a rate",
    (header) => {
      const rows = [
        ["Leistung", "Stunden", header, "Gesamt"],
        ["Beratung", "2", "95,00", "190,00"],
      ];
      expect(ratesIn(rows, "Umsatzsteuer 19 %")).toEqual([1900]);
    },
  );

  it.each(["Muster", "Zustand", "Baustand"])("is not %j", (header) => {
    const rows = [
      ["Beschreibung", "Menge", header, "Einzelpreis"],
      ["Buch", "1", "90 %", "100,00 €"],
    ];
    expect(ratesIn(rows, "Umsatzsteuer 19 %")).toEqual([1900]);
  });

  it.each(["Baustelle", "Muster-Nr.", "USt-Betrag"])("is found to the right of %j", (header) => {
    const rows = [
      ["Beschreibung", header, "Menge", "Einzelpreis", "USt", "Gesamt"],
      ["Buch", "12,00 €", "1", "100,00 €", "7 %", "100,00 €"],
    ];
    expect(ratesIn(rows)).toEqual([700]);
  });

  it("can be called “Steuersatz”, but is never the one with the total", () => {
    const rowsWith = (header: string, cell: string) => [
      ["Beschreibung", "Menge", "Einzelpreis", header],
      ["Buch", "1", "100,00 €", cell],
    ];
    expect(ratesIn(rowsWith("Steuersatz", "7 %"))).toEqual([700]);
    expect(ratesIn(rowsWith("Gesamt inkl. Umsatzsteuer", "107,00"), "Umsatzsteuer 7 %")).toEqual([700]);
  });

  it.each(["Einfuhrumsatzsteuer", "Zusatzsteuer"])("is no price under %j", (header) => {
    const rows = [
      ["Beschreibung", "Menge", header, "Einzelpreis"],
      ["Scanner", "1", "38,00", "200,00"],
    ];
    const { draft } = draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] });
    expect(draft.lines[0]?.unitPrice).toBe(200_000_000);
  });

  it("is not read from a discount or a commission that includes VAT", () => {
    for (const label of ["Rabatt inkl. MwSt.", "Provision zzgl. USt"]) {
      const rows = [
        ["Beschreibung", "Menge", label, "Einzelpreis"],
        ["Buch", "1", "10 %", "100,00 €"],
      ];
      const body = [
        { type: "table" as const, rows },
        { type: "paragraph" as const, text: "zzgl. 19 % MwSt." },
      ];
      const { draft } = draftFromDocument({ body, headers: [], footers: [] });
      expect(draft.lines[0]?.taxRate, label).toBe(1900);
    }
  });
});
