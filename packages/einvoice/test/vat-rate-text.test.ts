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

  it.each([
    "Rabatt 10 % (USt 19 %)",
    "Rabatt 10 % (MwSt. 19 %)",
    "Zwischensumme\nRabatt 10 %\nUmsatzsteuer 19 %",
    "Zwischensumme\nRabatt 10 %\nMwSt. 19 %",
    "Verwaltungspauschale 10 %\nUSt 19 %",
    "Nebenkosten 5 %\nMwSt. 19 %",
    "Agenturprovision 15 % (USt 19 %)",
    "Kundenrabatt in Höhe von 10 % (USt 19 %)",
    "Anzahlung 20 % MwSt. 7 %",
    "Abschlag 10 % MwSt. 7 %",
  ])("stays open beside another percentage: %j", (text) => {
    expect(rateWith(text)).toBeUndefined();
    expect(rateWith([[text, "100,00 €"]])).toBeUndefined();
  });

  it("is read beside a small discount that says so", () => {
    expect(rateWith("2 % Skonto, USt 7 %")).toBe(700);
    expect(rateWith("2 % Skonto")).toBe(1900);
    expect(rateWith("zzgl. MwSt. 2 % Skonto 10 %")).toBeUndefined();
    expect(rateWith("Skonto 2 % MwSt. 7 %")).toBeUndefined();
    expect(rateWith("USt 4 %\nRabatt 10 %")).toBeUndefined();
    expect(rateWith("zzgl. 7 % MwSt. 3 % Rabatt")).toBe(700);
    expect(rateWith([["2 % Skonto\n7 % USt", "2,00 €\n7,00 €"]])).toBe(700);
  });

  it("is read below a deduction without a percentage", () => {
    expect(rateWith([["Rabatt\n7 % MwSt.", "-10,00 €\n6,30 €"]])).toBe(700);
    expect(rateWith([["Rabatt\n7 % MwSt.\n19 % MwSt.", "-10,00 €\n3,15 €\n8,55 €"]])).toBeUndefined();
  });

  it.each(["zzgl. 20 % USt", "MwSt. 7,7 %", "Umsatzsteuer 16 %", "MwSt. 3,8 %\nSkonto 2 %"])(
    "stays open when it is not one of Germany's: %j",
    (text) => {
      expect(rateWith(text)).toBeUndefined();
      expect(rateWith("Umsatzsteuer 19 %", text)).toBeUndefined();
    },
  );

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
    [["MwSt. 7  %, MwSt. 19 %"]],
    [["zzgl. 7 u. 19 % MwSt."]],
    [["zzgl. 7, 19 % MwSt."]],
    [["zzgl. 7 + 19 % MwSt."]],
  ])("stays open when several are stated: %j", (texts) => {
    expect(rateWith(...texts)).toBeUndefined();
  });

  it("stays open when a cell states several, one per line", () => {
    expect(rateWith([["USt", "7 %\n19 %", "7,00 €\n19,00 €"]])).toBeUndefined();
  });

  it("is no list with a discount", () => {
    expect(rateWith("Umsatzsteuer 19 % und 2 % Skonto")).toBe(1900);
    expect(rateWith("Rabatt 5 % und 7 % MwSt.")).toBe(700);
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
  ])("is no term of payment: %j", (text) => {
    expect(rateWith(text)).toBeUndefined();
    expect(rateWith("Umsatzsteuer 7 %", text)).toBe(700);
  });

  it.each(["Alle Preise zzgl. MwSt. 3 % Nachlass", "2 % Skonto auf den Betrag inkl. MwSt."])(
    "is no small discount: %j",
    (text) => {
      expect(rateWith(text)).toBe(1900);
      expect(rateWith("Umsatzsteuer 7 %", text)).toBe(700);
    },
  );

  it("stays open beside a discount that could be a rate", () => {
    const text = "Alle Preise zzgl. MwSt. 5 % Neukunden-Rabatt.";
    expect(rateWith(text)).toBeUndefined();
    expect(rateWith("Umsatzsteuer 7 %", text)).toBeUndefined();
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

  it.each(["MwSt.7%", "zzgl.7% MwSt."])("is read right after a dot: %j", (text) => {
    expect(rateWith(text)).toBe(700);
  });

  it("is 19 % when only a VAT ID has a percent sign next to it", () => {
    expect(rateWith("USt.-IdNr. DE123456789 · 100 % Ökostrom")).toBe(1900);
    expect(rateWith("USt-IdNr. DE123456789 · 100 % Ökostrom")).toBe(1900);
    // "Rabatt %" neben "USt" könnte zu beiden gehören.
    expect(rateWith([["Rabatt %", "USt"]])).toBeUndefined();
    expect(rateWith([["Rabatt %", "USt"]], "Umsatzsteuer 7 %")).toBe(700);
  });

  it("stays open with more decimals than a rate has", () => {
    expect(rateWith("7,125 % MwSt")).toBeUndefined();
  });

  it("stays open when a cell or two rows state a reduced and a full rate", () => {
    const cell = ["Netto\nMwSt. erm. 7 %\nMwSt. 19 %\nBrutto", "100,00 €\n3,50 €\n9,50 €\n113,00 €"];
    expect(rateWith([cell], "Alle Preise zzgl. 19 % MwSt.")).toBeUndefined();
    expect(
      rateWith([["Umsatzsteuer auf Bücher 7 %\nUmsatzsteuer 19 %\nUmsatzsteuer gesamt", "x"]]),
    ).toBeUndefined();
    expect(
      rateWith([
        ["MwSt. erm. 7 %", "3,50 €"],
        ["MwSt. 19 %", "9,50 €"],
      ]),
    ).toBeUndefined();
  });

  it.each([
    "Nachtzuschlag 25 % USt 19 %",
    "Provision 15 % USt",
    "Rabatt: 10 % (USt nicht enthalten)",
    "zzgl. MwSt. 3 % bei Zahlung innerhalb 8 Tagen",
    "zzgl. MwSt. 5 % Neukundenrabatt",
    "Umsatzsteuer 7 % 7,00 €, 19 % 19,00 €",
    "USt 7 % bei Abnahme",
    "Umsatzsteuer 7 % bei Büchern",
    "Umsatzsteuer: 7 % für Bücher",
  ])("stays open when it is unclear what a percentage belongs to: %j", (text) => {
    expect(rateWith(text)).toBeUndefined();
  });

  it("stays open when the lines of cells do not tell what belongs together", () => {
    expect(rateWith([["Rabatt\n10 %\nUSt\n19 %", "x"]])).toBeUndefined();
    expect(rateWith([["Rabatt\nUSt", "10 %\n1,90 €"]])).toBeUndefined();
    // 7 % gehören zum Rabatt, nicht zur USt daneben.
    expect(rateWith([["Rabatt\nUSt", "7 %\n19,00 €"]])).toBeUndefined();
    expect(rateWith([["Zwischensumme\nTreuerabatt\nzzgl. MwSt.", "7 %\n100,00 €\n19,00 €"]])).toBeUndefined();
    expect(rateWith([["Netto\nUSt 7 %", "100,00 €\n7,00 €"]])).toBe(700);
  });

  it("is looked for below the headings of a table of sums", () => {
    const sums = (label: string, ...rates: string[]) => [
      ["Netto", label, "Brutto"],
      ...rates.map((rate) => ["100,00 €", rate, "107,00 €"]),
    ];
    expect(rateWith(sums("USt", "7 %"))).toBeUndefined();
    expect(rateWith(sums("USt-Satz", "7"))).toBeUndefined();
    expect(rateWith(sums("USt", "19 %"))).toBe(1900);
    expect(rateWith(sums("USt", "7 %", "19 %"))).toBeUndefined();
    expect(rateWith(sums("USt %", "7", "19"))).toBeUndefined();
  });

  it.each(["USt", "Satz", "%"])("stays open when only a bare number under %j names it", (label) => {
    expect(
      rateWith([
        ["Netto", label, "Brutto"],
        ["100,00 €", "7", "107,00 €"],
      ]),
    ).toBeUndefined();
  });

  it("stays open when a reduced rate is named without a number", () => {
    expect(rateWith("MwSt. erm. 7,00 €")).toBeUndefined();
  });

  it.each([
    "+ 7 % MwSt.",
    "davon 7 % MwSt.",
    "USt 7 % EUR 7,00",
    "Steuersatz: 7 %",
    "7 Prozent MwSt",
    "M.w.St. 7 %",
    "zzgl. 7\u00a0% USt",
  ])("is read in %j", (text) => {
    expect(rateWith(text)).toBe(700);
  });

  it("is never 19 % while the document has another percentage that could be it", () => {
    expect(rateWith("MwSt. 19%,7%")).toBeUndefined();
    expect(rateWith("Umsatzsteuer 7\t %, Umsatzsteuer 19 %")).toBeUndefined();
    expect(rateWith("MwSt. 7 v. H., MwSt. 19 %")).toBeUndefined();
    expect(rateWith("Umsatzsteuer 19 %", "Bücher: 7 %")).toBeUndefined();
    expect(rateWith("Umsatzsteuer", "7 %", "7,00 €")).toBeUndefined();
    const sums = ["7", "19"].map((rate) => [`${rate} %`, "100,00 €", `${rate},00 €`]);
    expect(rateWith([["Satz", "Netto", "MwSt."], ...sums])).toBeUndefined();
    for (const text of [
      "7 v. H. MwSt.",
      "sieben Prozent MwSt.",
      "7-prozentige MwSt.",
      "7 % Mw.St.",
      "zzgl. 7 %",
    ])
      expect(rateWith(text), text).toBeUndefined();
  });

  it.each([
    "Provision zzgl. USt 7 %",
    "Anzahlung inkl. MwSt.: 7 %",
    "zzgl. 7 % USt-freie Pauschale",
    "Provision zzgl. USt 15 %",
    "Steuer: 15 %",
  ])("stays open when the percentage may be of something with VAT: %j", (text) => {
    expect(rateWith(text)).toBeUndefined();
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
    rateWith(`7${" ".repeat(200)}und`.repeat(5));
    rateWith(`USt ${"1,".repeat(40_000)}`);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
