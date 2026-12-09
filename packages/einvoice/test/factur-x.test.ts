import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { facturXml } from "../src";
import { comparisonDrafts } from "./comparison-drafts";

/*
 * Das CII aus @speicherstadt/einvoice soll fachlich dasselbe sagen wie das, das write-cii.ts bis
 * #112 selbst geschrieben hat (fixtures/write-cii). Verglichen wird ohne Einrückung,
 * XML-Deklaration und Attribute der Wurzel (Namensräume, xsi:schemaLocation), und
 * Anführungszeichen im Text unmaskiert.
 */
const canonical = (xml: string): string =>
  xml
    .replace(/^<\?xml[^>]*\?>\s*/, "")
    .replace(/<rsm:CrossIndustryInvoice[^>]*>/, "<rsm:CrossIndustryInvoice>")
    .replace(/>\s+</g, "><")
    .replaceAll("&quot;", '"')
    .trim();

/**
 * BT-23, den das Paket immer schreibt (Geschäftsprozess nach PEPPOL BIS Billing 3.0); im CII D16B
 * optional (CrossIndustryInvoice_ReusableAggregateBusinessInformationEntity_100pD16B.xsd,
 * minOccurs="0"), nach CII-SR-003 höchstens einmal.
 */
const BUSINESS_PROCESS =
  "<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>";

/** Was write-cii.ts geschrieben hat, mit den zwei gewollten Unterschieden. */
const expected = (name: string, hasIban: boolean): string => {
  const before = canonical(
    readFileSync(new URL(`fixtures/write-cii/${name}.xml`, import.meta.url), "utf8"),
  ).replace("<rsm:ExchangedDocumentContext>", `<rsm:ExchangedDocumentContext>${BUSINESS_PROCESS}`);
  // BT-83 gehört zu den Zahlungsanweisungen (BG-16): ohne IBAN gibt es keine, also auch keinen Verwendungszweck.
  return hasIban ? before : before.replace(/<ram:PaymentReference>[^<]*<\/ram:PaymentReference>/, "");
};

describe("facturXml über @speicherstadt/einvoice", () => {
  it.each(comparisonDrafts)("schreibt fachlich dasselbe wie write-cii.ts: $title", ({ name, draft }) => {
    expect(canonical(facturXml(draft))).toBe(expected(name, Boolean(draft.seller.iban?.trim())));
  });
});
