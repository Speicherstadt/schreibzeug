import { describe, expect, it } from "vitest";
import {
  amount,
  draftProblems,
  exact,
  facturXml,
  type InvoiceDraft,
  isIban,
  readInvoiceXml,
  SMALL_BUSINESS_NOTE,
  totalsOf,
  type UncheckedLine,
} from "../src";
import { sampleDraft } from "./sample-draft";

const read = (xml: string) => {
  const result = readInvoiceXml(xml);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("totalsOf", () => {
  it("adds the lines, and the VAT once per rate from its base", () => {
    expect(totalsOf(sampleDraft())).toEqual({
      // 4 × 189,00; 2,5 × 95,00; 1 × 29,90
      lines: [75600, 23750, 2990],
      taxes: [
        { category: "S", rate: 1900, base: 99350, tax: 18877 },
        { category: "S", rate: 700, base: 2990, tax: 209 },
      ],
      net: 102340,
      tax: 19086,
      gross: 121426,
    });
  });

  it("rounds half away from zero, in cents", () => {
    const totals = totalsOf({
      taxMode: "regular",
      lines: [{ description: "x", quantity: 333_000, unit: "HUR", unitPrice: 10_500_000, taxRate: 1900 }],
    });
    // 0,333 × 10,50 = 3,4965 → 3,50; 19 % of 3,50 = 0,665 → 0,67
    expect(totals).toMatchObject({ lines: [350], net: 350, tax: 67, gross: 417 });
  });

  it("shows no VAT for a small business under § 19 UStG", () => {
    const totals = totalsOf({ ...sampleDraft(), taxMode: "small-business" });
    expect(totals.taxes).toEqual([{ category: "E", rate: 0, base: 102340, tax: 0 }]);
    expect(totals.gross).toBe(102340);
  });
});

describe("facturXml", () => {
  it("writes an EN 16931 invoice that reads back as written", () => {
    const xml = facturXml(sampleDraft());
    expect(xml).toContain("<ram:ID>urn:cen.eu:en16931:2017</ram:ID>");
    expect(read(xml)).toEqual({
      syntax: "cii",
      typeCode: "380",
      isCreditNote: false,
      number: "RE-2026-0042",
      issueDate: "2026-10-23",
      dueDate: "2026-11-06",
      currency: "EUR",
      seller: {
        name: "Lagertechnik Weber GmbH",
        vatId: "DE123456789",
        taxNumber: "201/123/45678",
        street: "Hafenstraße 12",
        postcode: "01067",
        city: "Dresden",
        country: "DE",
        email: "rechnung@lagertechnik-weber.example",
        iban: "DE02120300000000202051",
      },
      buyer: "Musterhandel KG",
      buyerReference: undefined,
      serviceFrom: "2026-10-01",
      serviceTo: "2026-10-20",
      taxes: [
        { rate: 1900, category: "S", base: 99350, tax: 18877 },
        { rate: 700, category: "S", base: 2990, tax: 209 },
      ],
      net: 102340,
      tax: 19086,
      gross: 121426,
      duePayable: 121426,
      lines: [
        { description: "Barcode-Scanner", quantity: 4000, unitCode: "H87", net: 75600, taxRate: 1900 },
        { description: "Einrichtung vor Ort", quantity: 2500, unitCode: "HUR", net: 23750, taxRate: 1900 },
        {
          description: "Handbuch & Schulungsunterlagen",
          quantity: 1000,
          unitCode: "H87",
          net: 2990,
          taxRate: 700,
        },
      ],
      paymentReference: "RE-2026-0042",
      iban: "DE02120300000000202051",
    });
  });

  it("writes a unit price and a quantity with all their decimals, the line amount in cents", () => {
    const draft = sampleDraft();
    const lines = draft.lines
      .slice(0, 1)
      .map((line) => ({ ...line, quantity: 1_000_500_000, unitPrice: 125_000 }));
    const xml = facturXml({ ...draft, lines });
    expect(xml).toContain("<ram:ChargeAmount>0.125</ram:ChargeAmount>");
    expect(xml).toMatch(/<ram:BilledQuantity[^>]*>1000\.5</);
    expect(read(xml).lines[0]?.net).toBe(12_506);
  });

  it("writes a single day of service as the delivery date", () => {
    const xml = facturXml({ ...sampleDraft(), serviceTo: "2026-10-01" });
    expect(xml).toContain("<ram:ActualDeliverySupplyChainEvent>");
    expect(xml).not.toContain("<ram:BillingSpecifiedPeriod>");
    expect(read(xml)).toMatchObject({ serviceFrom: "2026-10-01", serviceTo: "2026-10-01" });
  });

  it("writes a small business without VAT, its tax number as the seller's ID", () => {
    const draft = sampleDraft();
    const xml = facturXml({
      ...draft,
      taxMode: "small-business",
      seller: { ...draft.seller, vatId: undefined },
    });
    expect(xml).toMatch(/<ram:SellerTradeParty>\s*<ram:ID>201\/123\/45678<\/ram:ID>/);
    expect(xml).toContain(`<ram:ExemptionReason>${SMALL_BUSINESS_NOTE}</ram:ExemptionReason>`);
    expect(read(xml)).toMatchObject({
      taxes: [{ rate: 0, category: "E", base: 102340, tax: 0 }],
      tax: 0,
      gross: 102340,
    });
  });

  it("escapes what it writes, and leaves out what is empty", () => {
    const draft = sampleDraft();
    const xml = facturXml({
      ...draft,
      note: "Danke <3 & bis bald",
      seller: { ...draft.seller, email: " ", iban: undefined, bic: undefined },
    });
    expect(xml).toContain("<ram:Content>Danke &lt;3 &amp; bis bald</ram:Content>");
    expect(xml).not.toContain("EmailURIUniversalCommunication");
    expect(xml).not.toContain("PaymentMeans");
  });

  it("writes what XML 1.0 has no character for as a space", () => {
    const draft = sampleDraft();
    const [scanner, ...rest] = draft.lines;
    const lines = scanner ? [{ ...scanner, description: "Zeile\u000Bzwei\u0000\uFFFF" }, ...rest] : rest;
    const xml = facturXml({ ...draft, lines, note: "Gruß\uD800" });
    for (const forbidden of ["\u000B", "\u0000", "\uFFFF", "\uD800"]) expect(xml).not.toContain(forbidden);
    expect(read(xml).lines[0]?.description).toBe("Zeile zwei");
    expect(xml).toContain("<ram:Content>Gruß</ram:Content>");
  });
});

describe("draftProblems", () => {
  const textsOf = (draft: InvoiceDraft) => draftProblems(draft).map(({ text }) => text);

  it("finds nothing in a complete invoice", () => {
    expect(textsOf(sampleDraft())).toEqual([]);
  });

  it("names what is missing or wrong", () => {
    const draft = sampleDraft();
    expect(
      textsOf({
        ...draft,
        number: " ",
        dueDate: undefined,
        seller: { ...draft.seller, vatId: undefined, taxNumber: "", iban: "DE02 1203 0000 0000 2020 52" },
        buyer: { ...draft.buyer, city: "", country: "Deutschland" },
        lines: [{ description: "", quantity: 0, unit: "H87", unitPrice: 1_000_000, taxRate: 1900 }],
      }),
    ).toEqual([
      "Die Rechnungsnummer fehlt.",
      "Das Fälligkeitsdatum fehlt.",
      "Der Rechnungssteller braucht eine USt-IdNr. oder eine Steuernummer.",
      "Die IBAN stimmt nicht.",
      "Anschrift des Empfängers ist unvollständig (Straße, PLZ, Ort).",
      "Land des Empfängers fehlt (zwei Buchstaben, z. B. DE).",
      "Position 1 hat keine Beschreibung.",
      "Position 1 hat keine Menge.",
    ]);
    expect(textsOf({ ...draft, lines: [] })).toEqual(["Die Rechnung hat keine Positionen."]);
  });

  it("takes only days the calendar has", () => {
    const draft = sampleDraft();
    expect(textsOf({ ...draft, issueDate: "2026-02-31", dueDate: "2026-13-01" })).toEqual([
      "Das Rechnungsdatum fehlt.",
      "Das Fälligkeitsdatum ist kein Datum.",
    ]);
    expect(textsOf({ ...draft, issueDate: "2028-02-29" })).toEqual([]);
  });

  it("asks for the country prefix of a VAT ID, of seller and buyer (BR-CO-09)", () => {
    const draft = sampleDraft();
    expect(
      textsOf({
        ...draft,
        seller: { ...draft.seller, vatId: "123456789" },
        buyer: { ...draft.buyer, vatId: "1 23456789" },
      }),
    ).toEqual([
      "USt-IdNr. des Rechnungsstellers beginnt nicht mit dem Länderkürzel (z. B. DE123456789).",
      "USt-IdNr. des Empfängers beginnt nicht mit dem Länderkürzel (z. B. DE123456789).",
    ]);
    // So geschrieben, wie der Writer sie ausgibt: ohne Leerraum, in Großbuchstaben. Griechenland: EL;
    // „1A“ steht in der Codeliste von BR-CO-09.
    for (const vatId of ["DE 123 456 789", "de123456789", "EL123456789", "1A12345678"]) {
      expect(textsOf({ ...draft, buyer: { ...draft.buyer, vatId } })).toEqual([]);
    }
  });

  it("counts a field as empty when it is only characters XML 1.0 has not (BR-06)", () => {
    const draft = sampleDraft();
    expect(
      textsOf({
        ...draft,
        number: "\u0001",
        seller: { ...draft.seller, name: "\u0001\u0002", vatId: "\u000B", taxNumber: "\uFFFF" },
        buyer: { ...draft.buyer, street: "\u0008" },
        lines: draft.lines.map((line, index) =>
          index === 0 ? { ...line, description: "\u0001 \u0002" } : line,
        ),
      }),
    ).toEqual([
      "Die Rechnungsnummer fehlt.",
      "Name des Rechnungsstellers fehlt.",
      "Der Rechnungssteller braucht eine USt-IdNr. oder eine Steuernummer.",
      "Anschrift des Empfängers ist unvollständig (Straße, PLZ, Ort).",
      "Position 1 hat keine Beschreibung.",
    ]);
  });

  it("refuses a negative unit price, which EN 16931 forbids (BR-27)", () => {
    const draft = sampleDraft();
    const discount = {
      description: "Rabatt",
      quantity: 1_000_000,
      unit: "C62" as const,
      unitPrice: -10_000_000,
      taxRate: 1900,
    };
    expect(textsOf({ ...draft, lines: [...draft.lines, discount] })).toEqual([
      "Position 4 hat einen negativen Einzelpreis; Rabatte als eigene Position kann Schreibzeug noch nicht schreiben.",
    ]);
  });

  it("names the fields each problem is about, so a form can mark them", () => {
    const draft = sampleDraft();
    const fieldsOf = (changed: Partial<InvoiceDraft>) =>
      draftProblems({ ...draft, ...changed }).map(({ fields }) => fields);
    expect(fieldsOf({ number: "" })).toEqual([["number"]]);
    expect(fieldsOf({ issueDate: "", dueDate: undefined })).toEqual([["issueDate"], ["dueDate"]]);
    expect(fieldsOf({ serviceFrom: "2026-10-20", serviceTo: "2026-10-01" })).toEqual([["serviceTo"]]);
    // Eine Meldung zu mehreren Feldern: nur die, an denen es liegt.
    expect(fieldsOf({ buyer: { ...draft.buyer, street: "", city: " ", country: "" } })).toEqual([
      ["buyer.street", "buyer.city"],
      ["buyer.country"],
    ]);
    expect(
      fieldsOf({
        seller: { ...draft.seller, name: "", vatId: undefined, taxNumber: undefined, iban: "DE1" },
      }),
    ).toEqual([["seller.name"], ["seller.vatId", "seller.taxNumber"], ["seller.iban"]]);
    const [first, ...rest] = draft.lines;
    if (!first) throw new Error("The sample has no lines.");
    expect(fieldsOf({ lines: [first, { ...first, description: "", quantity: 0 }, ...rest] })).toEqual([
      ["lines.1.description"],
      ["lines.1.quantity"],
    ]);
    // Zu keinem Feld: Die Oberfläche zeigt sie am Formular.
    expect(fieldsOf({ lines: [] })).toEqual([[]]);
  });

  it("names the field of a due date, a VAT ID, a price and a tax rate that are wrong", () => {
    const draft = sampleDraft();
    const [first, ...rest] = draft.lines;
    if (!first) throw new Error("The sample has no lines.");
    const wrong = {
      ...draft,
      dueDate: "2026-13-01",
      seller: { ...draft.seller, vatId: "123456789", postcode: "" },
      buyer: { ...draft.buyer, vatId: "987654321" },
      lines: [first, { ...first, unitPrice: -10_000, taxRate: 10_001 }, ...rest],
    };
    expect(draftProblems(wrong).map(({ fields }) => fields)).toEqual([
      ["dueDate"],
      ["seller.postcode"],
      ["seller.vatId"],
      ["buyer.vatId"],
      ["lines.1.unitPrice"],
      ["lines.1.taxRate"],
    ]);
  });

  it("names a quantity, a price and a tax rate that could not be read, and takes 0 as given", () => {
    const problemsWith = (patch: Partial<UncheckedLine>) => {
      const draft = sampleDraft();
      return draftProblems({
        ...draft,
        lines: draft.lines.map((line) => ({ ...line, ...patch })).slice(0, 1),
      });
    };
    expect(problemsWith({ quantity: undefined })).toEqual([
      {
        code: "line_quantity_unreadable",
        position: 1,
        text: "Position 1 hat keine lesbare Menge (z. B. 2,5; höchstens sechs Nachkommastellen).",
        fields: ["lines.0.quantity"],
      },
    ]);
    expect(problemsWith({ unitPrice: undefined })).toEqual([
      {
        code: "line_price_unreadable",
        position: 1,
        text: "Position 1 hat keinen lesbaren Einzelpreis (z. B. 1.234,50; höchstens sechs Nachkommastellen).",
        fields: ["lines.0.unitPrice"],
      },
    ]);
    expect(problemsWith({ taxRate: undefined })).toEqual([
      {
        code: "line_tax_rate_invalid",
        position: 1,
        text: "Position 1 hat keinen gültigen Steuersatz (z. B. 19).",
        fields: ["lines.0.taxRate"],
      },
    ]);
    expect(problemsWith({ unitPrice: 0, taxRate: 0 })).toEqual([]);
  });

  it("marks only the start when one day of service, given once, is no date", () => {
    // Das Formular übernimmt „Leistung vom“, wenn „Leistung bis“ leer ist: Das leere Feld ist nicht falsch.
    expect(draftProblems({ ...sampleDraft(), serviceFrom: "20266-10-01", serviceTo: "20266-10-01" })).toEqual(
      [{ code: "service_invalid", text: "Der Leistungszeitraum ist kein Datum.", fields: ["serviceFrom"] }],
    );
  });

  it("says once that the service period is no date, for both of its ends", () => {
    expect(draftProblems({ ...sampleDraft(), serviceFrom: "gestern", serviceTo: "morgen" })).toEqual([
      {
        code: "service_invalid",
        text: "Der Leistungszeitraum ist kein Datum.",
        fields: ["serviceFrom", "serviceTo"],
      },
    ]);
  });
});

describe("numbers as the XML writes them", () => {
  it("writes amounts with two decimals and quantities without trailing zeros", () => {
    expect([amount(121426), amount(-7), amount(0)]).toEqual(["1214.26", "-0.07", "0.00"]);
    expect([exact(2_500_000), exact(4_000_000), exact(333_300)]).toEqual(["2.5", "4", "0.3333"]);
    expect([exact(189_000_000, 2), exact(125_000, 2), exact(-4000, 2)]).toEqual([
      "189.00",
      "0.125",
      "-0.004",
    ]);
  });

  it("checks IBANs by their check digits", () => {
    expect(isIban("DE02 1203 0000 0000 2020 51")).toBe(true);
    expect(isIban("de02120300000000202051")).toBe(true);
    expect(isIban("DE02 1203 0000 0000 2020 52")).toBe(false);
    expect(isIban("keine")).toBe(false);
  });
});
