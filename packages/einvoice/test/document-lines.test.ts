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
    [
      "je Hundert",
      HEADER,
      ["Schrauben", "250", "5,00 € je Hundert", "12,50 €"],
      "250",
      "1.250,00 €",
      "12,50 €",
    ],
    [
      "Preis je 100 Stück",
      ["Beschreibung", "Menge", "Preis je 100 Stück", "Gesamt"],
      ["Schrauben", "250", "5,00 €", "12,50 €"],
      "250",
      "1.250,00 €",
      "12,50 €",
    ],
    [
      "Rabatt",
      ["Beschreibung", "Menge", "Einzelpreis", "Rabatt", "Gesamt"],
      ["Buch", "3", "5,00 €", "10 %", "13,50 €"],
      "3",
      "15,00 €",
      "13,50 €",
    ],
    [
      "Stundensatz ohne Menge",
      ["Leistung", "Stundensatz", "Betrag"],
      ["3 Stunden Beratung", "5,00 €", "15,00 €"],
      "1",
      "5,00 €",
      "15,00 €",
    ],
  ])("leaves the price open and says why (%s)", (_, header, row, quantity, computed, total) => {
    expect(netOf(header, row)).toBeUndefined();
    expect(priceProblems(header, row)).toEqual([
      `Position 1: Im Dokument stehen 5,00 € als Einzelpreis und ${total} als Gesamtbetrag, aber ${quantity} × 5,00 € sind ${computed}. Bitte den Preis für eine Einheit eintragen, nach Abzug von Rabatt.`,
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

  it.each([
    "USt-Betrag",
    "MwSt.-Betrag",
    "Steuerbetrag",
    "U.St.-Betrag",
    "VAT-Betrag",
    "Umsatzst. Betrag",
    "Mehrwertst.-Betrag",
    "zzgl. USt-Betrag",
    "zzgl. MwSt. (Betrag)",
    "Mw.St.-Betrag",
    "U. St.-Betrag",
  ])("is not the VAT under %j", (column) => {
    const start = ["Beschreibung", "Menge"];
    expect(netOf([...start, "Gesamt", column], ["Buch", "1", "50,00 €", "3,50 €"])).toBe(5000);
    expect(netOf([...start, column, "Gesamt"], ["Buch", "1", "3,50 €", "50,00 €"])).toBe(5000);
    // Steht nur die Steuer da, bleibt der Preis offen.
    expect(netOf([...start, column], ["Buch", "1", "3,50 €"])).toBeUndefined();
    const priced = [...start, "Einzelpreis", column];
    expect(priceProblems(priced, ["Buch", "1", "50,00 €", "3,50 €"])).toEqual([]);
  });

  it("is the amount without VAT, not the gross total beside it", () =>
    expect(
      netOf(["Beschreibung", "Menge", "Gesamt", "exkl. MwSt. Betrag"], ["Buch", "1", "119,00 €", "100,00 €"]),
    ).toBe(10000));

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

  it.each([
    "Gesamt (o. MwSt.)",
    "Gesamt excl. MwSt.",
    "Betrag (steuerfrei)",
    "Summe inkl. Material",
    "Betrag August",
    "Betrag (privat)",
    "Betrag zzgl. MwSt.",
    "Nettobetrag zzgl. USt",
    "exkl. MwSt. Betrag",
    "ohne USt Betrag",
    "zzgl. USt Betrag netto",
  ])("may be %j", (column) =>
    expect(netOf(["Beschreibung", "Menge", column], ["Buch", "2", "50,00 €"])).toBe(5000),
  );

  it("is no weight and no number of hours", () => {
    const priced = ["Beschreibung", "Menge", "Einzelpreis", "Gesamtpreis"];
    for (const column of ["Gesamtgewicht", "Netto-Gewicht", "Netto (kg)", "Gesamtstunden"]) {
      expect(priceProblems([...priced, column], ["Buch", "2", "50,00 €", "100,00 €", "7,5"]), column).toEqual(
        [],
      );
      expect(netOf(["Beschreibung", "Menge", column, "Gesamt"], ["Buch", "2", "5", "100,00 €"]), column).toBe(
        10_000,
      );
    }
    const weights = [
      ["Artikel", "Brutto (kg)"],
      ["Buch", "7,5"],
    ];
    const lines = [HEADER, ["Buch", "2", "50,00 €", "100,00 €"]];
    const body = [weights, lines].map((rows) => ({ type: "table" as const, rows }));
    expect(draftFromDocument({ body, headers: [], footers: [] }).draft.lines).toHaveLength(1);
    expect(draftFromDocument({ body, headers: [], footers: [] }).draft.lines[0]?.unitPrice).toBe(50_000_000);
  });

  it("does not make a line of sums without a label", () => {
    const header = ["Beschreibung", "Menge", "Einzelpreis", "Netto", "Brutto"];
    const { lines } = draftOf(
      header,
      ["Buch", "2", "25,00 €", "50,00 €", "59,50 €"],
      ["", "", "", "", "59,50 €"],
    );
    expect(lines).toHaveLength(1);
  });
});

describe("a net column that is the unit price", () => {
  it.each([
    ["Einzel netto", "Gesamt"],
    ["Einzelbetrag netto", "Gesamtbetrag"],
    ["Netto/Stk", "Gesamt"],
    ["Netto je Stück", "Gesamt"],
    ["Netto", "Gesamt"],
  ])("%s, %s", (net, total) => {
    expect(netOf(["Beschreibung", "Menge", net, total], ["Buch", "2", "50,00 €", "100,00 €"])).toBe(10_000);
  });
});

it("looks for the price beside a description such as “Einzelleistung”", () => {
  const header = ["Einzelleistung", "Menge", "Preis", "Gesamt"];
  expect(netOf(header, ["Beratung", "2", "60,00 €", "100,00 €"])).toBeUndefined();
});

describe("the VAT rate beside a gross amount", () => {
  const rateIn = (header: string[], row: string[]) => draftOf(header, row).lines[0]?.taxRate;
  const priced = ["Beschreibung", "Menge", "Einzelpreis"];

  it("comes from its own column, never from the amount", () => {
    expect(
      rateIn([...priced, "Gesamt inkl. MwSt.", "MwSt."], ["Buch", "2", "50,00 €", "107,00 €", "7 %"]),
    ).toBe(700);
    expect(rateIn([...priced, "Gesamt inkl. Umsatzsteuer"], ["Buch", "1", "50,00", "59,50"])).toBe(1900);
    expect(
      rateIn([...priced, "Gesamt mit Umsatzsteuer", "USt %"], ["Buch", "1", "50,00", "53,50", "7"]),
    ).toBe(700);
  });
});
