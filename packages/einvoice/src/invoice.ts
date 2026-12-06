import { type IncomingInvoice, tryParseEInvoiceXml } from "@speicherstadt/einvoice/read";
import type { Invoice, Read } from "./types";

const toInvoice = (parsed: IncomingInvoice): Invoice => {
  const { postalCode, ...sellerRest } = parsed.seller;
  return {
    syntax: parsed.syntax,
    typeCode: parsed.typeCode,
    isCreditNote: parsed.isCreditNote,
    number: parsed.number,
    issueDate: parsed.issueDate,
    dueDate: parsed.dueDate,
    currency: parsed.currency,
    seller: { ...sellerRest, postcode: postalCode },
    buyer: parsed.buyer?.name,
    buyerReference: parsed.buyerReference,
    serviceFrom: parsed.serviceFrom,
    serviceTo: parsed.serviceTo,
    taxes: parsed.taxes,
    net: parsed.net,
    tax: parsed.tax,
    gross: parsed.gross,
    duePayable: parsed.duePayable,
    lines: parsed.lines,
    paymentReference: parsed.paymentReference,
    iban: parsed.iban,
  };
};

/** Parses CII (ZUGFeRD, Factur-X, XRechnung) or UBL XML via `@speicherstadt/einvoice/read`. */
export const readInvoiceXml = (xml: string): Read<Invoice> => {
  const result = tryParseEInvoiceXml(xml);
  return result.ok ? { ok: true, value: toInvoice(result.value) } : result;
};
