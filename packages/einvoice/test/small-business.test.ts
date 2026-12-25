import { describe, expect, it } from "vitest";
import { draftFromDocument } from "../src";
import { isSmallBusiness } from "../src/small-business";

/** Art der Besteuerung und Satz der Position in einer Rechnung mit diesem Hinweis. */
const readWith = (note: string) => {
  const rows = [
    ["Beschreibung", "Menge", "Einzelpreis"],
    ["Buch", "1", "100,00 €"],
  ];
  const body = [
    { type: "table" as const, rows },
    { type: "paragraph" as const, text: note },
  ];
  const { taxMode, lines } = draftFromDocument({ body, headers: [], footers: [] }).draft;
  return { taxMode, taxRate: lines[0]?.taxRate };
};

describe("a small business under § 19 UStG", () => {
  it.each([
    "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.",
    "Gemäß § 19 Abs. 1 UStG wird keine Umsatzsteuer berechnet.",
    "Nach § 19 Absatz 1 UStG steuerfrei.",
    "Kein Ausweis der Umsatzsteuer, § 19 Abs.1 UStG",
    "Gemäß § 19 Abs. 1 Satz 1 UStG wird keine Umsatzsteuer erhoben.",
    "Umsatzsteuer wird nicht ausgewiesen (§19 Abs.1 S.1 UStG).",
    "Steuerfrei nach § 19 (1) UStG",
    "Steuerfrei nach §19(1)UStG",
    "Steuerfrei nach § 19 I UStG",
    "Steuerfrei nach §\u00a019 Abs.\u00a01 UStG",
    "Steuerfrei nach § 19 Abs. 1 des Umsatzsteuergesetzes",
    "Gemäß § 19 Abs. 1 UStG wird auf den Ausweis der Umsatzsteuer verzichtet.",
    "Kein Ausweis von Umsatzsteuer, da Kleinunternehmer",
    "Als Kleinunternehmer nicht zum Ausweis der Umsatzsteuer berechtigt",
    "Nach § 19 Abs. 1 UStG wird Umsatzsteuer nicht berechnet.",
    "Gemäß § 19 Abs. 1 UStG ist der Betrag nicht umsatzsteuerpflichtig.",
    "Gemäß § 19 Abs. 1 UStG wird die MwSt. nicht ausgewiesen.",
    "Gemäß § 19 Abs. 1 UStG wird keine USt berechnet.",
    "Als Kleinunternehmer wird auf den Ausweis nach § 19 UStG verzichtet.",
    "Die Rechnung unterliegt nicht der Regelbesteuerung, § 19 UStG.",
  ])("is recognized: %s", (note) =>
    expect(readWith(note)).toEqual({ taxMode: "small-business", taxRate: undefined }),
  );

  it.each([
    "Leistung nach § 19a UStG",
    "Steuerschuldnerschaft des Leistungsempfängers, § 13b UStG",
    "Leistung nach § 19 Abs. 1 EStG",
    "Leistung nach § 19 Abs. 1 UStDV",
    "Leistung nach § 19 GewStG und § 14 UStG",
    "Gesamtumsatz nach § 19 Abs. 2 UStG",
    "Regelbesteuerung nach Verzicht, § 19 Abs. 3 UStG",
    "Leistung nach § 19 Abs. 11 UStG",
  ])("is not another provision: %s", (note) =>
    expect(readWith(note)).toEqual({ taxMode: "regular", taxRate: 1900 }),
  );

  it.each([
    "Wir sind kein Kleinunternehmer im Sinne des § 19 Abs. 1 UStG.",
    "Der Rechnungssteller ist nicht Kleinunternehmer nach § 19 UStG.",
    "§ 19 UStG findet keine Anwendung.",
    "§ 19 Abs. 1 UStG wird nicht angewendet.",
    "§ 19 UStG ist nicht anwendbar.",
    "Die Kleinunternehmerregelung (§ 19 UStG) gilt nicht.",
    "Die Kleinunternehmerregelung nach § 19 UStG wird nicht in Anspruch genommen.",
    "Auf die Anwendung des § 19 Abs. 1 UStG wurde verzichtet.",
    "Verzicht auf die Kleinunternehmerregelung nach § 19 Abs. 3 UStG",
    "Option zur Regelbesteuerung, § 19 Abs. 1 UStG",
  ])("is not claimed where the document denies it: %s", (note) =>
    expect(readWith(note)).toEqual({ taxMode: "regular", taxRate: 1900 }),
  );

  it("is looked for quickly in long texts", () => {
    const start = performance.now();
    isSmallBusiness([`§ 19${" ".repeat(50_000)}Abs. ${"auf § 19 UStG wird ".repeat(3000)}`]);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
