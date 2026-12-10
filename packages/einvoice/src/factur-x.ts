import { ciiXml } from "@speicherstadt/einvoice/cii";
import type {
  Address,
  Invoice,
  InvoiceLine,
  Party,
  PaymentMeans,
  TaxCategory,
} from "@speicherstadt/einvoice/model";
import {
  type DraftParty,
  type DraftSeller,
  type InvoiceDraft,
  SMALL_BUSINESS_NOTE,
  type TaxMode,
  taxCategory,
  totalsOf,
} from "./draft";
import type { BasisPoints, Cents, Millis } from "./types";
import { xmlChars } from "./xml-text";

/*
 * Factur-X / ZUGFeRD 2 im Profil EN 16931 ("COMFORT"): der Entwurf übersetzt in das EN-16931-Modell
 * von @speicherstadt/einvoice (Namen nach UBL, EN 16931-3-2, Beträge als fertige Dezimalzahlen),
 * das Paket schreibt daraus das CII (UN/CEFACT D16B) in der Reihenfolge seines Schemas.
 */

/** Ohne Zeichen, die XML 1.0 nicht kennt, ohne Leerraum an den Enden; was leer ist, lässt das Paket weg. */
const text = (value: string | undefined): string => xmlChars(value ?? "").trim();

const compact = (value: string): string => value.replace(/\s+/g, "").toUpperCase();

/** 123456 → "1234.56". */
export const amount = (cents: Cents): string => {
  const whole = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(whole / 100)}.${String(whole % 100).padStart(2, "0")}`;
};

/** 1500 → "1.5", 2000 → "2". */
export const quantity = (millis: Millis): string => {
  const whole = Math.abs(millis);
  const fraction = String(whole % 1000)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return `${millis < 0 ? "-" : ""}${Math.floor(whole / 1000)}${fraction ? `.${fraction}` : ""}`;
};

/** 1900 → "19", 750 → "7.5". */
const percent = (rate: BasisPoints): string => quantity(rate * 10);

const VAT = { "cbc:ID": "VAT" };

/** Umsatzsteuer nach UNTDID 5305 (BT-151, BT-118) mit Satz; bei E der Grund, den BR-E-10 verlangt. */
const vatCategory = (mode: TaxMode, rate: BasisPoints): TaxCategory => {
  const category = taxCategory(mode, rate);
  return {
    "cbc:ID": category,
    "cbc:Percent": percent(rate),
    ...(category === "E" ? { "cbc:TaxExemptionReason": SMALL_BUSINESS_NOTE } : {}),
    "cac:TaxScheme": VAT,
  };
};

const address = (party: DraftParty): Address => ({
  "cbc:StreetName": text(party.street),
  "cbc:CityName": text(party.city),
  "cbc:PostalZone": text(party.postcode),
  "cac:Country": { "cbc:IdentificationCode": text(party.country) },
});

/** USt-IdNr. (im CII schemeID VA) und Steuernummer (FC), soweit vorhanden. */
const registrations = (vatId: string | undefined, taxNumber?: string) => [
  ...(text(vatId) ? [{ "cbc:CompanyID": compact(text(vatId)), "cac:TaxScheme": VAT }] : []),
  ...(text(taxNumber) ? [{ "cbc:CompanyID": text(taxNumber), "cac:TaxScheme": { "cbc:ID": "FC" } }] : []),
];

const party = (draft: DraftParty, taxSchemes: ReturnType<typeof registrations>, id = ""): Party => {
  const email = text(draft.email);
  return {
    ...(id ? { "cac:PartyIdentification": { "cbc:ID": id } } : {}),
    "cac:PostalAddress": address(draft),
    "cac:PartyTaxScheme": taxSchemes,
    "cac:PartyLegalEntity": { "cbc:RegistrationName": text(draft.name) },
    ...(email ? { "cac:Contact": { "cbc:ElectronicMail": email } } : {}),
  };
};

/**
 * BR-CO-26 verlangt eine Kennung, eine Registrierung oder die USt-IdNr. des Verkäufers. Ohne
 * USt-IdNr., wie sie Kleinunternehmern oft fehlt, ist die Steuernummer seine Kennung (BT-29), wie
 * Haben sie schreibt.
 */
const seller = (draft: DraftSeller): Party =>
  party(draft, registrations(draft.vatId, draft.taxNumber), text(draft.vatId) ? "" : text(draft.taxNumber));

/**
 * BG-16: eine SEPA-Überweisung (UNTDID 4461, Code 58) auf das Konto des Verkäufers, BT-83 als
 * Verwendungszweck. Ohne IBAN gibt es keine Zahlungsanweisung und damit keinen BT-83: In der
 * UBL-Bindung (EN 16931-3-2) ist er cac:PaymentMeans/cbc:PaymentID, und eine Zahlungsanweisung
 * braucht nach BR-49 eine Zahlungsart (BT-81).
 */
const paymentMeans = (draft: DraftSeller, reference: string): PaymentMeans[] => {
  const iban = text(draft.iban);
  const bic = text(draft.bic);
  if (!iban) return [];
  return [
    {
      "cbc:PaymentMeansCode": "58",
      ...(reference ? { "cbc:PaymentID": reference } : {}),
      "cac:PayeeFinancialAccount": {
        "cbc:ID": compact(iban),
        // BT-85, der Kontoinhaber, ist freiwillig und steht nicht im Entwurf; leer lässt das Paket ihn weg.
        "cbc:Name": "",
        ...(bic ? { "cac:FinancialInstitutionBranch": { "cbc:ID": compact(bic) } } : {}),
      },
    },
  ];
};

const lines = (draft: InvoiceDraft, nets: Cents[], currency: string): InvoiceLine[] =>
  draft.lines.map((line, index) => ({
    "cbc:ID": String(index + 1),
    "cbc:InvoicedQuantity": quantity(line.quantity),
    "cbc:InvoicedQuantity@unitCode": line.unit,
    "cbc:LineExtensionAmount": amount(nets[index] ?? 0),
    "cbc:LineExtensionAmount@currencyID": currency,
    "cac:Item": {
      "cbc:Name": text(line.description),
      "cac:ClassifiedTaxCategory": vatCategory(
        draft.taxMode,
        draft.taxMode === "small-business" ? 0 : line.taxRate,
      ),
    },
    "cac:Price": { "cbc:PriceAmount": amount(line.unitPrice), "cbc:PriceAmount@currencyID": currency },
  }));

/** Ein Tag der Leistung ist das Lieferdatum (BT-72), ein Zeitraum der Rechnungszeitraum (BG-14). */
const service = (draft: InvoiceDraft): Pick<Invoice, "cac:Delivery" | "cac:InvoicePeriod"> => {
  const { serviceFrom: from, serviceTo: to } = draft;
  if (!from) return {};
  if (!to || to === from) return { "cac:Delivery": { "cbc:ActualDeliveryDate": from } };
  return { "cac:InvoicePeriod": { "cbc:StartDate": from, "cbc:EndDate": to } };
};

/** Der Entwurf als EN-16931-Rechnung; die Beträge rechnet totalsOf, das Paket rechnet nicht. */
const en16931Invoice = (draft: InvoiceDraft): Invoice => {
  const totals = totalsOf(draft);
  const currency = text(draft.currency);
  const net = amount(totals.net);
  const gross = amount(totals.gross);
  const notes = [draft.note, draft.taxMode === "small-business" ? SMALL_BUSINESS_NOTE : undefined]
    .map((note) => text(note))
    .filter((note) => note !== "");
  return {
    "cbc:ID": text(draft.number),
    "cbc:IssueDate": draft.issueDate,
    ...(draft.dueDate ? { "cbc:DueDate": draft.dueDate } : {}),
    "cbc:InvoiceTypeCode": "380",
    "cbc:Note": notes,
    "cbc:DocumentCurrencyCode": currency,
    "cbc:BuyerReference": text(draft.buyerReference),
    ...service(draft),
    "cac:AccountingSupplierParty": { "cac:Party": seller(draft.seller) },
    "cac:AccountingCustomerParty": { "cac:Party": party(draft.buyer, registrations(draft.buyer.vatId)) },
    "cac:PaymentMeans": paymentMeans(draft.seller, text(draft.paymentReference ?? draft.number)),
    "cac:TaxTotal": [
      {
        "cbc:TaxAmount": amount(totals.tax),
        "cbc:TaxAmount@currencyID": currency,
        "cac:TaxSubtotal": totals.taxes.map((group) => ({
          "cbc:TaxableAmount": amount(group.base),
          "cbc:TaxableAmount@currencyID": currency,
          "cbc:TaxAmount": amount(group.tax),
          "cbc:TaxAmount@currencyID": currency,
          "cac:TaxCategory": vatCategory(draft.taxMode, group.rate),
        })),
      },
    ],
    "cac:LegalMonetaryTotal": {
      "cbc:LineExtensionAmount": net,
      "cbc:LineExtensionAmount@currencyID": currency,
      "cbc:TaxExclusiveAmount": net,
      "cbc:TaxExclusiveAmount@currencyID": currency,
      "cbc:TaxInclusiveAmount": gross,
      "cbc:TaxInclusiveAmount@currencyID": currency,
      "cbc:PayableAmount": gross,
      "cbc:PayableAmount@currencyID": currency,
    },
    "cac:InvoiceLine": lines(draft, totals.lines, currency),
  };
};

/** Die Rechnung als Factur-X-XML (CII, Profil EN 16931). Vorher mit draftProblems prüfen. */
export const facturXml = (draft: InvoiceDraft): string => ciiXml(en16931Invoice(draft), "factur-x");
