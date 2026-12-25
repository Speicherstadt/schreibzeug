import { describe, expect, it } from "vitest";
import {
  type DocumentText,
  draftFromDocument,
  hasAllNumbers,
  parseDate,
  parseExact,
  parseMoney,
  parseRate,
  totalsOf,
} from "../src";

const p = (text: string) => ({ type: "paragraph" as const, text });

/** Schreibzeug's invoice template, filled in as a person would. */
const filledTemplate = (): DocumentText => ({
  body: [
    p("Lagertechnik Weber GmbH · Hafenstraße 12 · 01067 Dresden"),
    p("Musterhandel KG"),
    p("Marktplatz 1"),
    p("77815 Bühl"),
    p(""),
    p("Rechnung"),
    p("Rechnungsnummer RE-2026-0042 · Rechnungsdatum 23.10.2026 · Leistungszeitraum 01.10.2026 – 20.10.2026"),
    {
      type: "table",
      rows: [
        ["Pos.", "Beschreibung", "Menge", "Einzelpreis", "Gesamt"],
        ["1", "Barcode-Scanner", "4", "189,00 €", "756,00 €"],
        ["2", "Einrichtung vor Ort", "2,5 Std.", "95,00 €", "237,50 €"],
      ],
    },
    p(""),
    {
      type: "table",
      rows: [
        ["Summe netto", "993,50 €"],
        ["Umsatzsteuer 19 %", "188,77 €"],
        ["Rechnungsbetrag", "1.182,27 €"],
      ],
    },
    p(""),
    p("Bitte überweisen Sie den Betrag bis zum 06.11.2026 auf das unten genannte Konto."),
    p(""),
    p("Lagertechnik Weber GmbH · Jonas Weber · Hafenstraße 12 · 01067 Dresden"),
    p(
      "Steuernummer 201/123/45678 · USt-IdNr. DE123456789 · IBAN DE02 1203 0000 0000 2020 51 · BIC BYLADEM1001 · DKB",
    ),
  ],
  headers: [],
  footers: [],
});

describe("draftFromDocument", () => {
  /** Menge und Einzelpreis, wie sie aus einer Zeile des Dokuments gelesen werden. */
  const lineFrom = (quantity: string, price: string) => {
    const rows = [
      ["Beschreibung", "Menge", "Einzelpreis"],
      ["Beratung", quantity, price],
    ];
    const [line] = draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] }).draft
      .lines;
    return [line?.quantity, line?.unitPrice];
  };

  it.each(["nach Absprache", "1o0", "- 100", "50 – 80 €", "1'234.50"])(
    "leaves the price %j open",
    (price) => {
      expect(lineFrom("1", price)).toEqual([1_000_000, undefined]);
    },
  );

  it.each(["nach Aufwand", "1o0", "- 5", "2:30"])("leaves the quantity %j open", (quantity) => {
    expect(lineFrom(quantity, "10,00")).toEqual([undefined, 10_000_000]);
  });

  it.each([
    ["1000", "0,125 €", 12_500],
    ["1000", "0,004 €", 400],
    ["3", "0,335 €", 101],
    ["0,3333", "300,00 €", 9999],
  ])("reckons %s × %s without rounding either first", (quantity, price, net) => {
    const rows = [
      ["Beschreibung", "Menge", "Einzelpreis"],
      ["Schrauben", quantity, price],
    ];
    const { draft } = draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] });
    expect(hasAllNumbers(draft) && totalsOf(draft).net).toBe(net);
  });

  /** Der Einzelpreis einer Zeile, deren Gesamtbetrag auch dasteht. */
  const priceFrom = (quantity: string, price: string, total: string) => {
    const rows = [
      ["Beschreibung", "Menge", "Einzelpreis", "Gesamt"],
      ["Flyer", quantity, price, total],
    ];
    const { lines } = draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] }).draft;
    return lines[0]?.unitPrice;
  };

  it("takes a missing unit price from the total when it gives that total again", () => {
    expect(priceFrom("3", "", "10,00 €")).toBe(3_333_333);
    expect(priceFrom("1", "pauschal", "500,00 €")).toBe(500_000_000);
    // 100 € / 30000 auf sechs Stellen ergäbe 99,99 €.
    expect(priceFrom("30000", "", "100,00 €")).toBeUndefined();
  });

  it("does not replace a unit price with too many decimals by one from the total", () => {
    expect(priceFrom("100000", "0,1234567 €", "12.345,67 €")).toBeUndefined();
    expect(priceFrom("1000", "0,1234567 €", "123,46 €")).toBeUndefined();
  });

  /** Die Positionen einer Tabelle mit Gesamtspalte. */
  const linesWithTotal = (...lines: string[][]) => {
    const rows = [["Beschreibung", "Menge", "Einzelpreis", "Gesamt"], ...lines];
    return draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] }).draft.lines;
  };

  it("does not join the numbers of two paragraphs in one cell", () => {
    expect(lineFrom("4\n2", "189,00\n95,00")).toEqual([undefined, undefined]);
  });

  it("keeps a line without a description whose price it cannot read", () => {
    const lines = linesWithTotal(
      ["Scanner", "4", "189,00 €", "756,00 €"],
      ["", "2", "1'234,50 €", "2'469,00 €"],
      ["", "", "", ""],
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ description: "", quantity: 2_000_000, unitPrice: undefined });
  });

  it("keeps a line without a description that has only a price or only a total", () => {
    const lines = linesWithTotal(["", "2", "50,00 €", ""], ["", "2", "", "100,00 €"]);
    expect(lines.map((line) => line.unitPrice)).toEqual([50_000_000, 50_000_000]);
  });

  it("takes no percentage for a quantity or a price", () => {
    const lines = linesWithTotal(
      ["1. Abschlag", "30 %", "10.000,00 €", "3.000,00 €"],
      ["Rabatt", "1", "10 %", "-50,00 €"],
    );
    expect(lines.map(({ quantity, unitPrice }) => [quantity, unitPrice])).toEqual([
      [undefined, 10_000_000_000],
      [1_000_000, -50_000_000],
    ]);
  });

  it("takes a price it cannot read from the line's total, if that can be read", () => {
    const priceOf = (price: string, total: string) =>
      linesWithTotal(["Beratung", "2", price, total])[0]?.unitPrice;
    expect(priceOf("nach Absprache", "2.469,00 €")).toBe(1_234_500_000);
    expect(priceOf("", "1'234,50 €")).toBeUndefined();
  });

  it("takes one for no quantity and for a flat rate, and keeps a price of 0", () => {
    for (const quantity of ["", "[Menge]", "pauschal"])
      expect(lineFrom(quantity, "0,00 €"), quantity).toEqual([1_000_000, 0]);
    expect(lineFrom("2,5 m2", "12,50 €/m2")).toEqual([2_500_000, 12_500_000]);
    expect(lineFrom("0.250", "10,00")).toEqual([250_000, 10_000_000]);
  });

  /** Der Steuersatz einer Position, wenn unter der Tabelle diese Zeilen stehen. */
  const rateWith = (...texts: string[]) => {
    const rows = [
      ["Beschreibung", "Menge", "Einzelpreis"],
      ["Buch", "1", "100,00"],
    ];
    const body = [{ type: "table" as const, rows }, ...texts.map(p)];
    return draftFromDocument({ body, headers: [], footers: [] }).draft.lines[0]?.taxRate;
  };

  it.each([
    ["Umsatzsteuer 7 %", 700],
    ["zzgl. 7 % USt", 700],
    ["7,0 % MwSt", 700],
    ["USt. 7 %", 700],
    ["zzgl. 7.0 % MwSt", 700],
    ["7.7 % MwSt", 770],
    ["Umsatzsteuer 7.0 %", 700],
    ["Umsatzsteuer: 7 %", 700],
    ["USt (7 %)", 700],
    ["zzgl. 7 % (USt)", 700],
    ["USt-Satz 7 %", 700],
    ["MwSt.-Satz: 7 %", 700],
    ["USt-Betrag 7 %", 700],
    ["Mehrwertsteuer von 7 %", 700],
    ["Umsatzsteuer in Höhe von 7 %", 700],
    ["MwSt. (derzeit 7 %)", 700],
    ["zzgl. 7 % gesetzl. MwSt.", 700],
    ["zuzüglich 7 % gesetzlicher Umsatzsteuer", 700],
    ["Umsatzsteuer 0 %", 0],
    ["Preise zzgl. MwSt. 2 % Skonto bei Zahlung in 10 Tagen", 1900],
    ["Preise zzgl. MwSt. 2 % Skonto, 3 % Rabatt", 1900],
    ["Preise zzgl. MwSt., bei Zahlung in 10 Tagen 2 % Skonto", 1900],
    ["USt-IdNr. DE123456789, 50 % Anzahlung", 1900],
    ["Eine robuste 7 % Lösung", 1900],
  ])("reads the VAT rate in %j", (text, rate) => {
    expect(rateWith(text)).toBe(rate);
  });

  it.each([
    "Umsatzsteuer 1.234 %",
    "ermäßigte Umsatzsteuer: sieben %",
    "7 % ermäßigter Satz der USt",
    "USt 100 %",
    "Preise zzgl. MwSt. 50 % Anzahlung",
    "zzgl. USt, 10 % Treuerabatt",
    "Umsatzsteuer 7 % Skonto 2 %",
    "Umsatzsteuer 7 % Rabatt: 10 %",
  ])("leaves a VAT rate open that it cannot read: %j", (text) => {
    expect(rateWith(text)).toBeUndefined();
  });

  it("leaves the VAT rate open when the document states several", () => {
    expect(rateWith("Umsatzsteuer 19 %", "Umsatzsteuer 7 %")).toBeUndefined();
    expect(rateWith("zzgl. 7 % USt", "Umsatzsteuer 7,0 %")).toBe(700);
    expect(rateWith("Preise zzgl. MwSt. 2 % Skonto", "Umsatzsteuer 7 %")).toBe(700);
    expect(rateWith("Umsatzsteuer 19 % auf 100,00 €, 7 % USt auf 50,00 €")).toBeUndefined();
  });

  it("starts from 19 % only when the document states no rate, and without one under § 19 UStG", () => {
    expect(rateWith("Vielen Dank")).toBe(1900);
    expect(rateWith("Gemäß § 19 UStG ohne Umsatzsteuer")).toBeUndefined();
  });

  /** Die Steuersätze der Positionen aus einer Tabelle mit dieser Spalte. */
  const ratesOf = (header: string, cells: string[], ...texts: string[]) => {
    const rows = [
      ["Beschreibung", "Menge", header, "Einzelpreis"],
      ...cells.map((cell) => ["Buch", "1", cell, "100,00 €"]),
    ];
    const body = [{ type: "table" as const, rows }, ...texts.map(p)];
    return draftFromDocument({ body, headers: [], footers: [] }).draft.lines.map(({ taxRate }) => taxRate);
  };

  it("reads each line's rate from a column for it", () => {
    expect(ratesOf("USt", ["7 %", "19 %", "7.0 %"])).toEqual([700, 1900, 700]);
    expect(ratesOf("USt %", ["7", "19"])).toEqual([700, 1900]);
    expect(ratesOf("USt", ["7 %", ""], "Umsatzsteuer 7 %")).toEqual([700, 700]);
    expect(ratesOf("MwSt.-Satz", ["7", "", "ermäßigt"], "Umsatzsteuer 19 %")).toEqual([
      700,
      undefined,
      undefined,
    ]);
    expect(ratesOf("USt", ["7 %", "19 %"], "Umsatzsteuer 7 %", "Umsatzsteuer 19 %")).toEqual([700, 1900]);
  });

  it("takes no amount of VAT for a rate", () => {
    expect(ratesOf("USt", ["7,00 €", "19,00"], "Umsatzsteuer 7 %")).toEqual([700, 700]);
    expect(ratesOf("USt %", ["7,00 €"], "Umsatzsteuer 19 %")).toEqual([1900]);
    // Mit einer Zahl nennt die Überschrift selbst den Satz, darunter stehen die Beträge.
    expect(ratesOf("USt 19 %", ["38,00 €", "9,50"])).toEqual([1900, 1900]);
    expect(ratesOf("MwSt. (7 %)", ["4,20 €", "4,20"])).toEqual([700, 700]);
    expect(ratesOf("Preis inkl. 19 % MwSt.", ["59,50 €"])).toEqual([1900]);
  });

  it("prefers the column with the rate to the one with the amount of VAT", () => {
    const rateIn = (header: string[], row: string[], ...texts: string[]) => {
      const rows = [
        ["Beschreibung", "Einzelpreis", ...header, "Gesamt"],
        ["Buch", "50,00 €", ...row, "50,00 €"],
      ];
      const body = [{ type: "table" as const, rows }, ...texts.map(p)];
      return draftFromDocument({ body, headers: [], footers: [] }).draft.lines[0]?.taxRate;
    };
    expect(rateIn(["USt-Betrag", "USt-Satz"], ["3,50 €", "7 %"])).toBe(700);
    expect(rateIn(["MwSt. €", "MwSt. %"], ["3,50", "7"])).toBe(700);
    expect(rateIn(["USt"], ["0 %"], "Gemäß § 19 UStG ohne Umsatzsteuer")).toBeUndefined();
  });

  it("reads the rate from a table of sums", () => {
    const rows = [
      ["Beschreibung", "Menge", "Einzelpreis"],
      ["Buch", "1", "100,00 €"],
    ];
    const sums = [
      ["Netto", "", "100,00 €"],
      ["USt", "7 %", "7,00 €"],
    ];
    const body = [rows, sums].map((table) => ({ type: "table" as const, rows: table }));
    expect(draftFromDocument({ body, headers: [], footers: [] }).draft.lines[0]?.taxRate).toBe(700);
  });

  it("reads the filled-in invoice template", () => {
    expect(draftFromDocument(filledTemplate())).toEqual({
      draft: {
        number: "RE-2026-0042",
        issueDate: "2026-10-23",
        dueDate: "2026-11-06",
        serviceFrom: "2026-10-01",
        serviceTo: "2026-10-20",
        currency: "EUR",
        seller: {
          name: "Lagertechnik Weber GmbH",
          street: "Hafenstraße 12",
          postcode: "01067",
          city: "Dresden",
          country: "DE",
          vatId: "DE123456789",
          taxNumber: "201/123/45678",
          email: undefined,
          iban: "DE02 1203 0000 0000 2020 51",
          bic: "BYLADEM1001",
        },
        buyer: {
          name: "Musterhandel KG",
          street: "Marktplatz 1",
          postcode: "77815",
          city: "Bühl",
          country: "DE",
        },
        lines: [
          {
            description: "Barcode-Scanner",
            quantity: 4_000_000,
            unit: "C62",
            unitPrice: 189_000_000,
            taxRate: 1900,
          },
          {
            description: "Einrichtung vor Ort",
            quantity: 2_500_000,
            unit: "HUR",
            unitPrice: 95_000_000,
            taxRate: 1900,
          },
        ],
        taxMode: "regular",
      },
      statedTotal: 118227,
    });
  });

  it("leaves the template's placeholders empty", () => {
    const blank: DocumentText = {
      body: [
        p("[Firma] · [Straße Nr.] · [PLZ Ort]"),
        p("[Empfänger]"),
        p("[Straße Nr.]"),
        p("[PLZ Ort]"),
        p(""),
        p("Rechnungsnummer [Nr.] · Rechnungsdatum [Datum] · Leistungszeitraum [Zeitraum]"),
        {
          type: "table",
          rows: [
            ["Pos.", "Beschreibung", "Menge", "Einzelpreis", "Gesamt"],
            ["1", "[Leistung]", "1", "0,00 €", "0,00 €"],
          ],
        },
        p("Steuernummer [Nr.] · USt-IdNr. [DE…] · IBAN [DE…] · BIC […] · [Bank]"),
      ],
      headers: [],
      footers: [],
    };
    const { draft } = draftFromDocument(blank);
    expect(draft).toMatchObject({ number: "", issueDate: "", dueDate: undefined, serviceFrom: undefined });
    expect(draft.seller).toMatchObject({
      name: "",
      street: "",
      vatId: undefined,
      taxNumber: undefined,
      iban: undefined,
    });
    expect(draft.buyer).toMatchObject({ name: "", city: "" });
    expect(draft.lines).toEqual([
      { description: "", quantity: 1_000_000, unit: "C62", unitPrice: 0, taxRate: 1900 },
    ]);
  });

  it("reads a small business invoice with the bank in the footer and days to pay", () => {
    const { draft } = draftFromDocument({
      body: [
        p("Rechnung Nr. 2026-17"),
        p("Datum: 1. Oktober 2026"),
        {
          type: "table",
          rows: [
            ["Leistung", "Stunden", "Satz", "Betrag"],
            ["Webdesign", "12", "60,00", "720,00"],
            ["Hosting September", "", "", "15,00"],
          ],
        },
        p("Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."),
        p("Zahlbar innerhalb von 14 Tagen ohne Abzug."),
      ],
      headers: [],
      footers: [
        p("Anna Berger | Lindenweg 3a | 76530 Baden-Baden | anna@berger-design.example"),
        p("Steuer-Nr. 36/123/45678 | IBAN: DE02120300000000202051 | BIC BYLADEM1001"),
      ],
    });
    expect(draft).toMatchObject({
      number: "2026-17",
      issueDate: "2026-10-01",
      dueDate: "2026-10-15",
      taxMode: "small-business",
      seller: {
        name: "Anna Berger",
        street: "Lindenweg 3a",
        postcode: "76530",
        city: "Baden-Baden",
        email: "anna@berger-design.example",
        taxNumber: "36/123/45678",
        vatId: undefined,
        iban: "DE02 1203 0000 0000 2020 51",
      },
      lines: [
        {
          description: "Webdesign",
          quantity: 12_000_000,
          unit: "HUR",
          unitPrice: 60_000_000,
          taxRate: undefined,
        },
        { description: "Hosting September", quantity: 1_000_000, unitPrice: 15_000_000, taxRate: undefined },
      ],
    });
  });

  it("finds nothing in a document that is no invoice", () => {
    const { draft, statedTotal } = draftFromDocument({
      body: [p("Hallo Schreibzeug")],
      headers: [],
      footers: [],
    });
    expect(draft).toMatchObject({ number: "", issueDate: "", lines: [], taxMode: "regular" });
    expect(statedTotal).toBeUndefined();
  });
});

describe("the details", () => {
  const draftOf = (...texts: string[]) =>
    draftFromDocument({ body: texts.map(p), headers: [], footers: [] }).draft;

  it("does not take the end of the service period for the due date", () => {
    const draft = draftOf(
      "Rechnungsdatum 23.10.2026",
      "Leistungszeitraum 01.10.2026 bis 20.10.2026",
      "Zahlbar innerhalb von 14 Tagen.",
    );
    expect([draft.serviceFrom, draft.serviceTo, draft.dueDate]).toEqual([
      "2026-10-01",
      "2026-10-20",
      "2026-11-06",
    ]);
    expect(draftOf("Bitte zahlen Sie bis zum 06.11.2026.").dueDate).toBe("2026-11-06");
  });
});

describe("the seller's VAT ID", () => {
  const vatIdOf = (text: string) =>
    draftFromDocument({ body: [], headers: [], footers: [p(text)] }).draft.seller.vatId;

  it("ends where its country's format does, not in the next word", () => {
    expect(vatIdOf("USt-IdNr. DE123456789 Amtsgericht Dresden HRB 1")).toBe("DE123456789");
    expect(vatIdOf("USt-IdNr.: DE 123 456 789 · IBAN DE02 1203 0000 0000 2020 51")).toBe("DE123456789");
    expect(vatIdOf("USt-Id ATU12345678 Firmenbuch")).toBe("ATU12345678");
    expect(vatIdOf("USt-IdNr. FRXX123456789 Paris")).toBe("FRXX123456789");
    expect(vatIdOf("USt-IdNr. DE12345 Amtsgericht")).toBeUndefined();
  });
});

describe("the table of invoice lines", () => {
  const linesOf = (rows: string[][]) =>
    draftFromDocument({ body: [{ type: "table", rows }], headers: [], footers: [] }).draft.lines;

  it("does not take the VAT rate column for the unit price", () => {
    const lines = linesOf([
      ["Beschreibung", "Menge", "USt-Satz", "Einzelpreis", "Gesamt"],
      ["Scanner", "4", "19 %", "189,00 €", "756,00 €"],
    ]);
    expect(lines.map((line) => line.unitPrice)).toEqual([189_000_000]);
  });

  it("leaves out the rows of sums inside the table", () => {
    const lines = linesOf([
      ["Pos.", "Beschreibung", "Menge", "Einzelpreis", "Gesamt"],
      ["1", "Scanner", "4", "189,00 €", "756,00 €"],
      ["", "Zwischensumme", "", "", "756,00 €"],
      ["2", "Gesamtpaket Wartung", "1", "120,00 €", "120,00 €"],
      ["", "Summe netto", "", "", "876,00 €"],
      ["", "zzgl. USt 19 %", "", "", "166,44 €"],
      ["", "Gesamt", "", "", "1.042,44 €"],
      ["", "Netto-Summe", "", "", "876,00 €"],
      ["", "USt-Betrag 19 %", "", "", "166,44 €"],
      ["", "Brutto-Betrag", "", "", "1.042,44 €"],
    ]);
    expect(lines.map((line) => line.description)).toEqual(["Scanner", "Gesamtpaket Wartung"]);
  });

  it("keeps a line whose description only starts like a sum, without a quantity column", () => {
    const lines = linesOf([
      ["Leistung", "Betrag"],
      ["USt-Voranmeldung September 2026", "150,00 €"],
      ["Umsatzsteuer-Jahreserklärung 2025", "480,00 €"],
      ["Netto-Lohnabrechnung Oktober", "90,00 €"],
      ["Summe netto", "720,00 €"],
    ]);
    expect(lines.map((line) => line.description)).toEqual([
      "USt-Voranmeldung September 2026",
      "Umsatzsteuer-Jahreserklärung 2025",
      "Netto-Lohnabrechnung Oktober",
    ]);
  });

  it("takes an hourly rate for the price, not for the hours", () => {
    const lines = linesOf([
      ["Leistung", "Stundensatz", "Stunden", "Betrag"],
      ["Beratung", "95,00 €", "2,5", "237,50 €"],
    ]);
    expect(lines).toEqual([
      { description: "Beratung", quantity: 2_500_000, unit: "HUR", unitPrice: 95_000_000, taxRate: 1900 },
    ]);
  });
});

describe("German numbers and dates", () => {
  it("reads amounts, quantities and rates", () => {
    expect(parseMoney("1.182,27 €")).toBe(118227);
    expect(parseMoney("1182.27")).toBe(118227);
    expect(parseMoney("-5,5")).toBe(-550);
    expect(parseMoney("2.500")).toBe(250000);
    expect(parseMoney("kein Betrag")).toBeUndefined();
    expect(parseExact("2,5 Std.")).toBe(2_500_000);
    expect(parseExact("0,123456 €")).toBe(123_456);
    expect(parseExact("0,1250000")).toBe(125_000);
    expect(parseExact("0,1234567")).toBeUndefined();
    expect(parseRate("7,5 %")).toBe(750);
  });

  it("reads dates in the ways Germans write them", () => {
    expect(parseDate("23.10.2026")).toBe("2026-10-23");
    expect(parseDate("am 3.1.26")).toBe("2026-01-03");
    expect(parseDate("1. März 2026")).toBe("2026-03-01");
    expect(parseDate("2026-10-23")).toBe("2026-10-23");
    expect(parseDate("31.02.2026")).toBeUndefined();
    expect(parseDate("[Datum]")).toBeUndefined();
  });
});
