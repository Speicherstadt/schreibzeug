import { extractEmbeddedXml } from "@speicherstadt/einvoice/read-pdf";
import { readInvoiceXml } from "./invoice";
import type { Invoice, Read } from "./types";

export { readInvoiceXml } from "./invoice";
export type * from "./types";
export { extractEmbeddedXml };

/** The invoice a PDF carries: the attachment's name, its XML, and what that XML says. */
export type EmbeddedInvoice = { filename: string; xml: string; invoice: Read<Invoice> };

/** The e-invoice in a ZUGFeRD or Factur-X PDF, read; null for a PDF without invoice XML. */
export const readEmbeddedInvoice = async (pdf: Uint8Array): Promise<EmbeddedInvoice | null> => {
  const embedded = await extractEmbeddedXml(pdf);
  return embedded && { ...embedded, invoice: readInvoiceXml(embedded.xml) };
};
export {
  type DraftLine,
  type DraftParty,
  type DraftSeller,
  draftProblems,
  hasAllNumbers,
  type InvoiceDraft,
  isIban,
  SMALL_BUSINESS_NOTE,
  type TaxGroup,
  type TaxMode,
  type Totals,
  taxCategory,
  totalsOf,
  UNITS,
  type UncheckedDraft,
  type UncheckedLine,
  type UnitCode,
} from "./draft";
export { amount, exact, facturXml } from "./factur-x";
export { type DocumentPrefill, type DocumentText, draftFromDocument, type TextBlock } from "./from-document";
export { addDays, parseDate, parseExact, parseMoney, parseRate } from "./german";
export { FACTURX_FILENAME, zugferdPdf, zugferdXmp } from "./zugferd-pdf";
