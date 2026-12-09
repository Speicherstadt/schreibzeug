import { describe, expect, it } from "vitest";
import type { InvoiceDraft } from "../src";
import { facturXml } from "../src/factur-x";
import { facturXml as facturXmlBefore } from "../src/write-cii";
import { sampleDraft } from "./sample-draft";

/*
 * Das CII aus @speicherstadt/einvoice soll fachlich dasselbe sagen wie das, das write-cii.ts bis
 * #112 selbst geschrieben hat. Verglichen wird ohne Einrückung, XML-Deklaration und Attribute der
 * Wurzel (Namensräume, xsi:schemaLocation), und Anführungszeichen im Text unmaskiert.
 */
const canonical = (xml: string): string =>
  xml
    .replace(/^<\?xml[^>]*\?>\s*/, "")
    .replace(/<rsm:CrossIndustryInvoice[^>]*>/, "<rsm:CrossIndustryInvoice>")
    .replace(/>\s+</g, "><")
    .replaceAll("&quot;", '"')
    .trim();

/** BT-23, den das Paket immer schreibt (Geschäftsprozess nach PEPPOL BIS Billing 3.0). */
const BUSINESS_PROCESS =
  "<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>";

/** Was write-cii.ts geschrieben hat, mit den zwei gewollten Unterschieden. */
const expected = (draft: InvoiceDraft): string => {
  const before = canonical(facturXmlBefore(draft)).replace(
    "<rsm:ExchangedDocumentContext>",
    `<rsm:ExchangedDocumentContext>${BUSINESS_PROCESS}`,
  );
  // BT-83 gehört zu den Zahlungsanweisungen (BG-16): ohne IBAN gibt es keine, also auch keinen Verwendungszweck.
  return draft.seller.iban?.trim()
    ? before
    : before.replace(/<ram:PaymentReference>[^<]*<\/ram:PaymentReference>/, "");
};

const sample = sampleDraft();
const [scanner, ...rest] = sample.lines;

const drafts: Record<string, InvoiceDraft> = {
  "regulär, zwei Steuersätze, Zeitraum, IBAN und BIC": sample,
  "Kleinunternehmer ohne USt-IdNr.": {
    ...sample,
    taxMode: "small-business",
    seller: { ...sample.seller, vatId: undefined },
  },
  "ein Tag der Leistung": { ...sample, serviceTo: "2026-10-01" },
  "ohne Konto, Notiz mit Sonderzeichen, leere E-Mail": {
    ...sample,
    note: 'Danke <3 & "bis" bald',
    seller: { ...sample.seller, email: " ", iban: undefined, bic: undefined },
  },
  "Position zu 0 %, Käufer mit USt-IdNr. und E-Mail, Leitweg-ID, eigener Verwendungszweck, ohne BIC": {
    ...sample,
    buyerReference: "04011000-12345-34",
    paymentReference: "Kunde 4711",
    buyer: { ...sample.buyer, vatId: "DE 987 654 321", email: "einkauf@musterhandel.example" },
    seller: { ...sample.seller, bic: undefined },
    lines: [
      ...sample.lines,
      { description: "Fachbuch", quantity: 1000, unit: "H87", unitPrice: 4500, taxRate: 0 },
    ],
  },
  "ohne Leistungsdatum und Fälligkeit": {
    ...sample,
    serviceFrom: undefined,
    serviceTo: undefined,
    dueDate: undefined,
  },
  "Zeichen, die XML 1.0 nicht kennt": {
    ...sample,
    note: "Gruß\uD800",
    lines: scanner ? [{ ...scanner, description: "Zeile\u000Bzwei\u0000\u{FFFF}" }, ...rest] : rest,
  },
};

describe("facturXml über @speicherstadt/einvoice", () => {
  it.each(Object.entries(drafts))("schreibt fachlich dasselbe wie zuvor: %s", (_, draft) => {
    expect(canonical(facturXml(draft))).toBe(expected(draft));
  });
});
