import { describe, expect, it } from "vitest";
import { type DocumentText, draftFromDocument } from "../src";

const p = (text: string) => ({ type: "paragraph" as const, text });
const table = (rows: string[][]) => ({ type: "table" as const, rows });

/** Der Steuersatz einer Position zu 100 €, wenn darunter diese Zeilen oder Tabellen stehen. */
const rateWith = (...blocks: Array<string | string[][]>) => {
  const body: DocumentText["body"] = [
    table([
      ["Beschreibung", "Menge", "Einzelpreis"],
      ["Buch", "1", "100,00 €"],
    ]),
    ...blocks.map((block) => (typeof block === "string" ? p(block) : table(block))),
  ];
  return draftFromDocument({ body, headers: [], footers: [] }).draft.lines[0]?.taxRate;
};

describe("the VAT rate in the text", () => {
  it.each(["Anzahlung", "Rabatt"])("is read in a cell whose next line is %j", (label) => {
    const sums = [
      [`Summe netto\nUmsatzsteuer 7 %\n${label}\nRechnungsbetrag`, "100,00 €\n7,00 €\n50,00 €\n57,00 €"],
    ];
    expect(rateWith(sums)).toBe(700);
    expect(rateWith(`Umsatzsteuer 7 %\t${label} 50,00 €`)).toBe(700);
  });

  it("is not the discount in front of it", () => {
    expect(rateWith("Rabatt 10 % (USt 19 %)")).toBe(1900);
    expect(rateWith([["Zwischensumme\nRabatt 10 %\nUmsatzsteuer 19 %", "100,00 €\n10,00 €\n17,10 €"]])).toBe(
      1900,
    );
    expect(rateWith("zzgl. 7 % MwSt. 3 % Rabatt")).toBe(700);
    expect(rateWith("Rabatt 10 % (MwSt. 19 %)")).toBe(1900);
    expect(rateWith([["Zwischensumme\nRabatt 10 %\nMwSt. 19 %", "100,00 €\n10,00 €\n17,10 €"]])).toBe(1900);
    expect(rateWith([["2 % Skonto\n7 % USt", "2,00 €\n7,00 €"]])).toBe(700);
    expect(rateWith("Rabatt 5 % und 7 % MwSt.")).toBe(700);
  });

  it.each([
    ["Verwaltungspauschale 10 %\nUSt 19 %", 1900],
    ["Nebenkosten 5 %\nMwSt. 19 %", 1900],
    ["Agenturprovision 15 % (USt 19 %)", 1900],
    ["Kundenrabatt in Höhe von 10 % (USt 19 %)", 1900],
    ["Skonto 2 % MwSt. 7 %", 700],
    ["Anzahlung 20 % MwSt. 7 %", 700],
    ["Abschlag 10 % MwSt. 7 %", 700],
  ])("is not the other percentage in front of it: %j", (text, rate) => {
    expect(rateWith([[text, "100,00 €"]])).toBe(rate);
  });

  it("is read below a deduction without a percentage", () => {
    expect(rateWith([["Rabatt\n7 % MwSt.", "-10,00 €\n6,30 €"]])).toBe(700);
    expect(rateWith([["Rabatt\n7 % MwSt.\n19 % MwSt.", "-10,00 €\n3,15 €\n8,55 €"]])).toBeUndefined();
  });

  it.each([
    ["zzgl. 20 % USt", 2000],
    ["zzgl. 27 % USt", 2700],
  ])("can be one from another country: %j", (text, rate) => {
    expect(rateWith(text)).toBe(rate);
  });

  it("is not another percentage behind it", () => {
    expect(rateWith([["Buch inkl. 7 % USt", "10 %", "90,00 €"]])).toBe(700);
    expect(rateWith("zzgl. 7 % USt 50 % bei Lieferung")).toBe(700);
  });

  it.each([
    [["Alle Preise zzgl. 7 % bzw. 19 % MwSt."]],
    [["Enthalten sind 7 % und 19 % MwSt."]],
    [["MwSt. 7 % / 19 %"]],
    [["Umsatzsteuer 19 % 19,00 €", "Umsatzsteuer ermäßigt 7 % 3,50 €"]],
    [["zzgl. 19 % MwSt.", "zzgl. 7 % ermäßigte MwSt."]],
    [["Umsatzsteuer 19 %", "Umsatzsteuersatz 7 %"]],
    [["7 % USt 19 % USt"]],
    [["MwSt. 7 %, 19 %"]],
    [["Enthalten: 7 %, 19 % MwSt."]],
    [["zzgl. 7 % oder 19 % MwSt."]],
    [["zzgl. 7 % sowie 19 % MwSt."]],
    [["Alle Preise zzgl. 7 bzw. 19 % MwSt."]],
    [["zzgl. 7/19 % MwSt."]],
    [["zzgl. 7 % + 19 % MwSt."]],
    [["zzgl. 7 % & 19 % MwSt."]],
  ])("stays open when several are stated: %j", (texts) => {
    expect(rateWith(...texts)).toBeUndefined();
  });

  it("stays open when a cell states several, one per line", () => {
    expect(rateWith([["USt", "7 %\n19 %", "7,00 €\n19,00 €"]])).toBeUndefined();
  });

  it("is no list with a discount", () => {
    expect(rateWith("Umsatzsteuer 19 % und 2 % Skonto")).toBe(1900);
    expect(rateWith("50 % Anzahlung und 19 % MwSt.")).toBe(1900);
  });

  it.each([
    "Alle Preise zzgl. MwSt. 50 % bei Auftragserteilung, Rest nach Abnahme.",
    "Alle Preise zzgl. MwSt. 50 % bei Auftragserteilung und 50 % bei Abnahme.",
    "Alle Preise zzgl. MwSt. 30 % Anzahlung und 70 % bei Abnahme.",
    "Alle Preise zzgl. MwSt. 50 % bei Bestellung.",
    "Alle Preise zzgl. MwSt. 50 % bei Vertragsabschluss.",
    "Alle Preise zzgl. MwSt. 50 % bei Fertigstellung.",
    "Alle Preise zzgl. MwSt. 30 % Vorkasse.",
    "Alle Preise zzgl. MwSt. 30 % Vorauszahlung.",
    "Alle Preise zzgl. MwSt. 5 % Neukunden-Rabatt.",
    "Alle Preise zzgl. MwSt. 3 % Nachlass",
    "2 % Skonto auf den Betrag inkl. MwSt.",
  ])("is no term of payment: %j", (text) => {
    expect(rateWith(text)).toBe(1900);
    expect(rateWith("Umsatzsteuer 7 %", text)).toBe(700);
  });

  it.each(["bei Lieferung", "im Voraus", "nach Auftragserteilung"])(
    "is never higher than any VAT rate in the EU: 50 percent %j",
    (term) => {
      expect(rateWith(`Alle Preise zzgl. MwSt. 50 % ${term}`)).toBeUndefined();
      expect(rateWith("Umsatzsteuer 19 %", `Alle Preise zzgl. MwSt. 50 % ${term}`)).toBe(1900);
    },
  );

  it("stays open in front of a deduction in euros on the same line", () => {
    expect(rateWith("Umsatzsteuer 7 % Anzahlung 50,00 €")).toBeUndefined();
    expect(rateWith("Umsatzsteuer 7 % Vorauszahlung 1.100,00 €")).toBeUndefined();
  });

  it("is read before “bei” when that names no payment", () => {
    expect(rateWith("Umsatzsteuer 7 % bei Büchern")).toBe(700);
  });

  it.each(["MwSt.7%", "zzgl.7% MwSt."])("is read right after a dot: %j", (text) => {
    expect(rateWith(text)).toBe(700);
  });

  it("is 19 % when only a VAT ID or a discount has a percent sign next to it", () => {
    expect(rateWith("USt.-IdNr. DE123456789 · 100 % Ökostrom")).toBe(1900);
    expect(rateWith("USt-IdNr. DE123456789 · 100 % Ökostrom")).toBe(1900);
    expect(rateWith([["Rabatt %", "USt"]])).toBe(1900);
  });

  it("stays open with more decimals than a rate has", () => {
    expect(rateWith("7,125 % MwSt")).toBeUndefined();
  });

  it("is read in the footer, too", () => {
    const body = [
      table([
        ["Beschreibung", "Menge", "Einzelpreis"],
        ["Buch", "1", "100,00 €"],
      ]),
    ];
    const { draft } = draftFromDocument({ body, headers: [], footers: [p("Umsatzsteuer 7 %")] });
    expect(draft.lines[0]?.taxRate).toBe(700);
  });

  it("is looked for in a long list of percentages without growing slow", () => {
    const start = performance.now();
    rateWith("7 % und ".repeat(40_000));
    rateWith("Rabatt 7 % ".repeat(20_000));
    rateWith(`7${" ".repeat(120)}und`.repeat(5));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
