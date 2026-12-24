import type { InvoiceDraft } from "@schreibzeug/einvoice/draft";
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
  lines: [{ description: "x", quantity: 1000, unit: "C62", unitPrice: 100, taxRate: 1900 }],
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
        { description: "Einrichtung", quantity: 2500, unit: "HUR", unitPrice: 109550, taxRate: 1900 },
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
    ["1.234,50", 123_450],
    ["1,234.50", 123_450],
    ["1234.5", 123_450],
    ["1.234,50 €", 123_450],
    ["EUR 50,- ", 5000],
    ["-5", -500],
    ["12,50 €/m2", 1250],
    ["0.250", 25],
  ])("reads the price %j", (text, cents) => {
    expect(lineWith({ unitPrice: text })?.unitPrice).toBe(cents);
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
    expect(priceOf(undefined)).toBe("");
  });

  it("shows no amount for a line without a quantity or a price", () => {
    const line = { description: "x", quantity: 2500, unit: "C62" as const, unitPrice: 1000, taxRate: 1900 };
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
