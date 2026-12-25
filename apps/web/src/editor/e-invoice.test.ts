import { draftProblems, hasAllNumbers, type InvoiceDraft, totalsOf } from "@schreibzeug/einvoice/draft";
import { describe, expect, it } from "vitest";
import {
  draftFromForm,
  eInvoiceNameFor,
  emptyLine,
  formFromDraft,
  type LineForm,
  lineTotalText,
  type SellerForm,
  withRemembered,
} from "./e-invoice";

const seller: SellerForm = {
  name: "Lagertechnik Weber GmbH",
  street: "Hafenstraße 12",
  postcode: "01067",
  city: "Dresden",
  country: "DE",
  vatId: "",
  email: "",
  taxNumber: "201/123/45678",
  iban: "",
  bic: "",
};

const plainDraft: InvoiceDraft = {
  number: "1",
  issueDate: "2026-10-23",
  currency: "EUR",
  seller: { ...seller, vatId: undefined },
  buyer: { name: "B", street: "S 1", postcode: "12345", city: "O", country: "DE" },
  lines: [{ description: "x", quantity: 1_000_000, unit: "C62", unitPrice: 1_000_000, taxRate: 1900 }],
  taxMode: "regular",
};

describe("the e-invoice form", () => {
  it("turns what is typed into the draft and back", () => {
    const form = {
      number: " RE-1 ",
      issueDate: "2026-10-23",
      dueDate: "",
      serviceFrom: "2026-10-20",
      serviceTo: "",
      taxMode: "regular" as const,
      seller,
      buyer: {
        name: "Musterhandel KG",
        street: "Marktplatz 1",
        postcode: "77815",
        city: "Bühl",
        country: "de",
        vatId: "",
        email: "",
      },
      buyerReference: "",
      lines: [
        {
          description: "Einrichtung",
          quantity: "2,5",
          unit: "HUR" as const,
          unitPrice: "1.095,50",
          taxRate: "19",
        },
        { ...emptyLine("7"), quantity: "x" },
      ],
    };
    const draft = draftFromForm(form);
    expect(draft).toMatchObject({
      number: "RE-1",
      dueDate: undefined,
      serviceFrom: "2026-10-20",
      serviceTo: "2026-10-20",
      seller: { vatId: undefined, taxNumber: "201/123/45678" },
      buyer: { country: "DE" },
      buyerReference: undefined,
      lines: [
        {
          description: "Einrichtung",
          quantity: 2_500_000,
          unit: "HUR",
          unitPrice: 1_095_500_000,
          taxRate: 1900,
        },
        { description: "", quantity: undefined, unit: "C62", unitPrice: undefined, taxRate: 700 },
      ],
    });
    expect(formFromDraft(draft).lines[0]).toEqual({
      description: "Einrichtung",
      quantity: "2,5",
      unit: "HUR",
      unitPrice: "1095,50",
      taxRate: "19",
    });
  });

  const lineWith = (patch: Partial<LineForm>, taxMode: "regular" | "small-business" = "regular") => {
    const line = { ...emptyLine(), description: "x", unitPrice: "10", ...patch };
    return draftFromForm({ ...formFromDraft(plainDraft), lines: [line], taxMode }).lines[0];
  };

  it.each(["", " ", "abc", "1o0", "5x3", "- 5", "−5", "50-", ",50", ".50", "1½", "1'234.50"])(
    "leaves %j unread instead of taking it for a number",
    (text) => {
      expect(lineWith({ quantity: text })?.quantity).toBeUndefined();
      expect(lineWith({ unitPrice: text })?.unitPrice).toBeUndefined();
      expect(lineWith({ taxRate: text })?.taxRate).toBeUndefined();
    },
  );

  it.each([
    ["0", 0],
    ["0,00", 0],
    ["1.234,50", 1_234_500_000],
    ["1,234.50", 1_234_500_000],
    ["1234.5", 1_234_500_000],
    ["1.234,50 €", 1_234_500_000],
    ["EUR 50,- ", 50_000_000],
    ["-5", -5_000_000],
    ["12,50 €/m2", 12_500_000],
    ["0.250", 250_000],
    ["0,123456", 123_456],
  ])("reads the price %j", (text, micros) => {
    expect(lineWith({ unitPrice: text })?.unitPrice).toBe(micros);
  });

  it.each([
    ["1000", "0,125", 12_500],
    ["1000", "0,004", 400],
    ["3", "0,335", 101],
    ["0,3333", "300", 9999],
  ])("reckons %s × %s € without rounding either first", (quantity, unitPrice, net) => {
    const line = { ...emptyLine(), description: "x", quantity, unitPrice };
    const draft = draftFromForm({ ...formFromDraft(plainDraft), lines: [line] });
    expect(hasAllNumbers(draft) && totalsOf(draft).net).toBe(net);
  });

  it("asks again for more than six decimals of a price or a quantity instead of rounding them", () => {
    expect(lineWith({ unitPrice: "0,1234567" })?.unitPrice).toBeUndefined();
    expect(lineWith({ quantity: "0,1234567" })?.quantity).toBeUndefined();
  });

  it("reads a rate of 0 % and one with its sign, and needs none for a small business", () => {
    expect(lineWith({ taxRate: "0" })?.taxRate).toBe(0);
    expect(lineWith({ taxRate: "19 %" })?.taxRate).toBe(1900);
    expect(lineWith({ taxRate: "" }, "small-business")?.taxRate).toBe(0);
  });

  it("shows a price of 0 as 0, and one the document lacks as empty", () => {
    const [line] = plainDraft.lines;
    const priceOf = (unitPrice: number | undefined) =>
      formFromDraft({ ...plainDraft, lines: line ? [{ ...line, unitPrice }] : [] }).lines[0]?.unitPrice;
    expect(priceOf(0)).toBe("0,00");
    expect(priceOf(125_000)).toBe("0,125");
    expect(priceOf(undefined)).toBe("");
  });

  it("shows a quantity and a price from the document with all six decimals", () => {
    const line = {
      description: "x",
      quantity: 333_333,
      unit: "C62" as const,
      unitPrice: 123_456,
      taxRate: 1900,
    };
    const form = formFromDraft({ ...plainDraft, lines: [line] });
    expect(form.lines[0]).toMatchObject({ quantity: "0,333333", unitPrice: "0,123456" });
    expect(draftFromForm(form).lines).toEqual([line]);
  });

  it("says why a price is open only while its field is empty", () => {
    const openPrice = {
      reason: "conflict" as const,
      quantity: 250_000_000,
      unitPrice: 5_000_000,
      total: 1250,
    };
    const lines = [
      {
        description: "Schrauben",
        quantity: 250_000_000,
        unit: "H87" as const,
        unitPrice: undefined,
        taxRate: 1900,
        openPrice,
      },
    ];
    const form = formFromDraft({ ...plainDraft, lines });
    const problemsWith = (unitPrice: string) =>
      draftProblems(draftFromForm({ ...form, lines: form.lines.map((line) => ({ ...line, unitPrice })) }))
        .filter(({ fields }) => fields.includes("lines.0.unitPrice"))
        .map(({ text }) => text);
    expect(problemsWith("")).toEqual([expect.stringMatching(/5,00.€.*12,50.€.*1\.250,00.€/)]);
    expect(problemsWith("abc")).toEqual([expect.stringContaining("keinen lesbaren Einzelpreis")]);
    expect(problemsWith("0,05")).toEqual([]);
  });

  it("does not ask a small business for a net price", () => {
    const openPrice = { reason: "gross" as const, unitPrice: 59_500_000 };
    const line = { description: "Buch", quantity: 2_000_000, unit: "H87" as const, unitPrice: undefined };
    const form = formFromDraft({ ...plainDraft, lines: [{ ...line, taxRate: 1900, openPrice }] });
    const textsFor = (taxMode: "regular" | "small-business") =>
      draftProblems(draftFromForm({ ...form, taxMode })).map(({ text }) => text);
    expect(textsFor("regular").join()).toContain("Nettopreis");
    expect(textsFor("small-business").join()).not.toContain("Nettopreis");
    // Ein Widerspruch in der Zeile bleibt auch ohne Umsatzsteuer einer.
    const conflict = { reason: "conflict" as const, quantity: 2_000_000, unitPrice: 5_000_000, total: 900 };
    const lines = form.lines.map((entry) => ({ ...entry, openPrice: conflict }));
    const texts = draftProblems(draftFromForm({ ...form, lines, taxMode: "small-business" }));
    expect(texts.map(({ text }) => text).join()).toContain("als Gesamtbetrag");
  });

  it("shows no amount for a line without a quantity or a price", () => {
    const line = {
      description: "x",
      quantity: 2_500_000,
      unit: "C62" as const,
      unitPrice: 10_000_000,
      taxRate: 1900,
    };
    expect(lineTotalText(line)).toBe("25,00");
    expect(lineTotalText({ ...line, quantity: undefined })).toBe("–");
    expect(lineTotalText({ ...line, unitPrice: undefined })).toBe("–");
  });

  it("shows no VAT rate for a small business", () => {
    const draft = draftFromForm({
      ...formFromDraft(plainDraft),
      taxMode: "small-business",
    });
    expect(draft.lines[0]?.taxRate).toBe(0);
  });

  it("fills what the document leaves empty from the remembered seller", () => {
    expect(
      withRemembered(seller, {
        name: "Alt",
        iban: "DE02 1203 0000 0000 2020 51",
        email: "a@b.example",
        country: "AT",
      }),
    ).toEqual({ ...seller, iban: "DE02 1203 0000 0000 2020 51", email: "a@b.example", country: "AT" });
  });

  it("names the file after the document", () => {
    expect(eInvoiceNameFor("Rechnung 2026-42.docx")).toBe("Rechnung 2026-42 (E-Rechnung).pdf");
  });
});
