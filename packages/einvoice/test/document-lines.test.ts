import { describe, expect, it } from "vitest";
import { draftProblems, lineAmount } from "../src/draft";
import { draftFromDocument } from "../src/from-document";

/** Der Entwurf aus einer Tabelle: die Überschriften und eine Zeile je Position. */
const draftOf = (header: string[], ...rows: string[][]) =>
  draftFromDocument({ body: [{ type: "table", rows: [header, ...rows] }], headers: [], footers: [] }).draft;

/** Der Nettobetrag der ersten Position in Cent; offen, wenn ihr Preis offen ist. */
const netOf = (header: string[], row: string[]) => {
  const line = draftOf(header, row).lines[0];
  if (line?.quantity === undefined || line.unitPrice === undefined) return undefined;
  return lineAmount(line.quantity, line.unitPrice);
};

/** Die Meldungen am Einzelpreis der ersten Position. */
const priceProblems = (header: string[], row: string[]) =>
  draftProblems(draftOf(header, row))
    .filter(({ fields }) => fields.includes("lines.0.unitPrice"))
    .map(({ text }) => text.replace(/\u00a0/g, " "));

const HEADER = ["Beschreibung", "Menge", "Einzelpreis", "Gesamt"];

describe("a line whose price contradicts its total", () => {
  it.each([
    ["je Hundert", HEADER, ["Schrauben", "250", "5,00 € je Hundert", "12,50 €"], "1.250,00 €", "12,50 €"],
    [
      "Preis je 100 Stück",
      ["Beschreibung", "Menge", "Preis je 100 Stück", "Gesamt"],
      ["Schrauben", "250", "5,00 €", "12,50 €"],
      "1.250,00 €",
      "12,50 €",
    ],
    [
      "Rabatt",
      ["Beschreibung", "Menge", "Einzelpreis", "Rabatt", "Gesamt"],
      ["Buch", "3", "5,00 €", "10 %", "13,50 €"],
      "15,00 €",
      "13,50 €",
    ],
    [
      "Stundensatz ohne Menge",
      ["Leistung", "Stundensatz", "Betrag"],
      ["3 Stunden Beratung", "5,00 €", "15,00 €"],
      "5,00 €",
      "15,00 €",
    ],
  ])("leaves the price open and says why (%s)", (_, header, row, computed, total) => {
    expect(netOf(header, row)).toBeUndefined();
    expect(priceProblems(header, row)).toEqual([
      `Position 1: Im Dokument stehen 5,00 € als Einzelpreis und ${total} als Gesamtbetrag; mit der Menge ergäben sich ${computed}. Bitte den richtigen Einzelpreis eintragen.`,
    ]);
  });

  it("takes a price with more decimals whose total is rounded", () => {
    expect(netOf(HEADER, ["Teil", "3", "0,333 €", "1,00 €"])).toBe(100);
    expect(netOf(HEADER, ["Porto", "1", "0,00 €", "0,00 €"])).toBe(0);
  });

  it("names only an unreadable price as unreadable", () => {
    expect(priceProblems(HEADER, ["Buch", "2", "1o0", ""])).toEqual([
      "Position 1 hat keinen lesbaren Einzelpreis (z. B. 1.234,50; höchstens sechs Nachkommastellen).",
    ]);
  });
});

describe("the column with a line's net total", () => {
  it.each([
    [
      ["Netto", "USt-Betrag"],
      ["50,00 €", "9,50 €"],
    ],
    [
      ["Netto", "USt", "Brutto"],
      ["50,00 €", "9,50 €", "59,50 €"],
    ],
    [
      ["Netto", "USt", "Bruttobetrag"],
      ["50,00 €", "9,50 €", "59,50 €"],
    ],
    [
      ["Netto", "USt", "Gesamt"],
      ["50,00 €", "9,50 €", "59,50 €"],
    ],
    [
      ["Nettobetrag", "Gesamt inkl. MwSt."],
      ["50,00 €", "59,50 €"],
    ],
    [
      ["Gesamt", "Steuerbetrag"],
      ["50,00 €", "9,50 €"],
    ],
    [
      ["Gesamt ohne MwSt.", "Gesamt mit MwSt."],
      ["50,00 €", "59,50 €"],
    ],
    [["Betrag zzgl. USt"], ["50,00 €"]],
    [
      ["Nettogewicht", "Gesamt"],
      ["3,5 kg", "50,00 €"],
    ],
    [
      ["Gesamt", "Rabattbetrag"],
      ["50,00 €", "5,00 €"],
    ],
    [
      ["Rabatt", "Betrag nach Rabatt"],
      ["0 %", "50,00 €"],
    ],
    [["Betrag inkl. Rabatt"], ["50,00 €"]],
  ])("is found in %j", (columns, cells) => {
    expect(netOf(["Beschreibung", "Menge", ...columns], ["Buch", "2", ...cells])).toBe(5000);
    // Mit Einzelpreis bestätigt sie ihn, ohne falsch zu warnen.
    const priced = ["Beschreibung", "Menge", "Einzelpreis", ...columns];
    expect(priceProblems(priced, ["Buch", "2", "25,00 €", ...cells])).toEqual([]);
  });

  it.each(["Brutto", "Bruttobetrag", "Gesamt inkl. MwSt.", "Gesamt (brutto)"])(
    "is not %j, but the line is there with an open price",
    (column) => {
      const { lines } = draftOf(
        ["Beschreibung", "Menge", column],
        ["Buch", "2", "59,50 €"],
        ["", "1", "10,00 €"],
      );
      expect(lines.map(({ unitPrice }) => unitPrice)).toEqual([undefined, undefined]);
    },
  );
});
