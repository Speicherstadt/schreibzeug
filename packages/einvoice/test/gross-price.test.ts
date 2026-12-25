import { describe, expect, it } from "vitest";
import { draftProblems } from "../src/draft";
import { draftFromDocument } from "../src/from-document";

/** Der Entwurf aus einer Tabelle mit einer Position und diesen Zeilen darunter. */
const draftOf = (header: string[], row: string[], ...texts: string[]) => {
  const paragraphs = texts.map((text) => ({ type: "paragraph" as const, text }));
  const body = [{ type: "table" as const, rows: [header, row] }, ...paragraphs];
  return draftFromDocument({ body, headers: [], footers: [] }).draft;
};

const priceOf = (header: string[], row: string[], ...texts: string[]) =>
  draftOf(header, row, ...texts).lines[0]?.unitPrice;

const problemOf = (header: string[], row: string[], ...texts: string[]) =>
  draftProblems(draftOf(header, row, ...texts))
    .filter(({ fields }) => fields.includes("lines.0.unitPrice"))
    .map(({ text }) => text.replace(/\u00a0/g, " "));

const priced = (label: string) => ["Beschreibung", "Menge", label, "Gesamt"];
const BOOKS = ["Buch", "2", "59,50 €", "119,00 €"];
const WITH_PRICE =
  "Position 1: Im Dokument stehen 59,50 € als Einzelpreis mit Umsatzsteuer. Bitte den Nettopreis für eine Einheit eintragen.";
const WITHOUT_PRICE =
  "Position 1: Im Dokument steht nur ein Preis mit Umsatzsteuer. Bitte den Nettopreis für eine Einheit eintragen.";

describe("a price with VAT in the document", () => {
  it.each([
    "Einzelpreis inkl. MwSt.",
    "Einzelpreis brutto",
    "Bruttopreis",
    "Preis (inkl. 19 % MwSt.)",
    "Preis einschl. USt",
    "Preis mit Umsatzsteuer",
    "Preis inkl. 19 %",
    "Preis inkl. M.w.St.",
  ])("stays open under %j, and the message says why", (label) => {
    expect(priceOf(priced(label), BOOKS)).toBeUndefined();
    expect(problemOf(priced(label), BOOKS)).toEqual([WITH_PRICE]);
  });

  it.each([
    "Alle Preise inkl. 19 % MwSt.",
    "Die Preise verstehen sich in Euro einschließlich der gesetzlichen Umsatzsteuer.",
    "Einzelpreise inkl. USt",
    "Alle Preise sind Bruttopreise.",
    "Alle Preise incl. MwSt.",
    "Alle Preise enthalten die gesetzliche Umsatzsteuer.",
    "Die Preise beinhalten 19 % MwSt.",
    "In den Preisen ist die MwSt. enthalten.",
    "Alle Preise mit MwSt.",
    "Alle Preise zzgl. Versand, inkl. MwSt.",
    "Alle Preise in Euro inkl. gesetzl. MwSt., zahlbar in 14 Tagen",
    "Alle Preise inkl. MwSt. zzgl. Versand",
    "Alle Preise inkl. MwSt. und zuzüglich Versand- und Verpackungskosten",
    "Im Preis ist die gesetzliche MwSt. enthalten.",
    "Alle Beträge inkl. 19 % MwSt.",
  ])("stays open when the document says so: %j", (text) => {
    expect(problemOf(priced("Einzelpreis"), BOOKS, text)).toEqual([WITH_PRICE]);
    expect(problemOf(["Beschreibung", "Gesamt"], ["Buch", "119,00 €"], text)).toEqual([WITHOUT_PRICE]);
    // Die Überschrift ist genauer als der Satz.
    expect(priceOf(priced("Einzelpreis netto"), BOOKS, text)).toBe(59_500_000);
  });

  it.each([
    "Rechnungsbetrag inkl. 19 % MwSt. 141,61 €",
    "Alle Preise zzgl. MwSt.",
    "Alle Preise netto, der Rechnungsbetrag inkl. 19 % MwSt.",
    "Preise ohne Umsatzsteuer; Versand inkl. MwSt.",
    "Alle Preise inkl. Versand",
    "Alle Preise inkl. Versand, zzgl. MwSt.",
    "Preise inkl. Versand und zuzüglich MwSt.",
    "Alle Preise nicht inkl. MwSt.",
    "Alle Preise inkl. Lieferung. Umsatzsteuer 19 %: 19,00 €",
    "Preise inkl. Verpackung. Steuernummer 201/123/45678",
    "Preise inkl. Versand, USt-IdNr. DE123456789",
    "Alle Preise in Euro, Gesamt inkl. 19 % MwSt.: 119,00 €",
    "Alle Preise in Euro, Total inkl. MwSt. 119,00 €",
    "Die Preise sind Nettopreise, brutto 119,00 €",
    "Preise in Euro mit gesondert ausgewiesener MwSt.",
    "Versand inkl. MwSt. Alle Preise in Euro.",
    "Alle Preise in EUR, zahlbar inkl. MwSt. 119,00 €",
    "Alle Preise sind Nettopreise. Bruttopreise auf Anfrage.",
    "Preise für Verbraucher verstehen sich inkl. MwSt., für Unternehmer zzgl. MwSt.",
    "Der Preis inkl. MwSt. beträgt 141,61 €",
    "Im Preis ist die MwSt. nicht enthalten.",
    "Die Preise enthalten keine MwSt.",
    "Preise inkl. Verpackung zzgl. Versand und MwSt.",
    "Alle Beträge in Euro, zzgl. MwSt.",
  ])("is not what %j means", (text) => {
    expect(priceOf(priced("Einzelpreis"), BOOKS, text)).toBe(59_500_000);
  });

  it("stays open when quantity × price gives exactly the gross total beside it", () => {
    const header = ["Beschreibung", "Menge", "Einzelpreis", "Gesamt inkl. MwSt."];
    expect(problemOf(header, BOOKS)).toEqual([WITH_PRICE]);
    expect(priceOf(header, ["Buch", "2", "50,00 €", "119,00 €"])).toBe(50_000_000);
    expect(priceOf(header, BOOKS, "Umsatzsteuer 0 %")).toBe(59_500_000);
    expect(priceOf(header, BOOKS, "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.")).toBe(59_500_000);
  });

  it("gives way to a net price beside it, in either order", () => {
    const net = (header: string[], cells: string[]) =>
      priceOf(["Beschreibung", "Menge", ...header, "Gesamt netto"], ["Buch", "2", ...cells, "100,00 €"]);
    expect(net(["Preis brutto", "Preis netto"], ["59,50 €", "50,00 €"])).toBe(50_000_000);
    expect(net(["Preis netto", "Preis brutto"], ["50,00 €", "59,50 €"])).toBe(50_000_000);
  });

  it.each([
    ["Preisnachlass", "5,00 €"],
    ["Einzelgewicht", "3,00"],
    ["Rabattsatz", "10 %"],
    ["Preisgruppe", "3"],
    ["Gesamtpreis netto", "100,00 €"],
  ])("does not give way to %j, which is no price of a unit", (label, cell) => {
    const row = (cells: string[]) => ["Buch", "2", ...cells];
    expect(problemOf(["Beschreibung", "Menge", "Preis brutto", label], row(["59,50 €", cell]))).toEqual([
      WITH_PRICE,
    ]);
    expect(problemOf(["Beschreibung", "Menge", label, "Preis brutto"], row([cell, "59,50 €"]))).toEqual([
      WITH_PRICE,
    ]);
  });

  it("takes “Gesamtpreis” for the total of a line", () => {
    const header = (label: string) => ["Beschreibung", "Menge", label];
    expect(priceOf(header("Gesamtpreis"), ["Buch", "2", "100,00 €"])).toBe(50_000_000);
    expect(problemOf(header("Gesamtpreis brutto"), ["Buch", "2", "119,00 €"])).toEqual([WITHOUT_PRICE]);
  });

  it("is the net price at a rate of 0 %, and no message where there is no price at all", () => {
    expect(priceOf(priced("Einzelpreis brutto"), BOOKS, "Umsatzsteuer 0 %")).toBe(59_500_000);
    expect(problemOf(priced("Einzelpreis brutto"), ["Lieferung im Mai", "", "", ""])).toEqual([
      expect.stringContaining("keinen lesbaren Einzelpreis"),
    ]);
  });

  it("is the net price too for a small business, and when it is 0", () => {
    const note = "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.";
    expect(priceOf(priced("Einzelpreis brutto"), BOOKS, note)).toBe(59_500_000);
    expect(priceOf(priced("Einzelpreis"), BOOKS, note, "Alle Preise inkl. MwSt.")).toBe(59_500_000);
    expect(priceOf(priced("Einzelpreis brutto"), ["Porto", "1", "0,00 €", "0,00 €"])).toBe(0);
  });

  it("is named as such where only a gross total stands", () => {
    const header = ["Beschreibung", "Menge", "Gesamt inkl. MwSt."];
    expect(problemOf(header, ["Buch", "2", "119,00 €"])).toEqual([WITHOUT_PRICE]);
  });
});
