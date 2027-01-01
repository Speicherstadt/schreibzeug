import type { InvoiceDraft } from "../src";
import { sampleDraft } from "./sample-draft";

/*
 * Die Entwürfe, für die write-cii.ts bis #112 das CII geschrieben hat; was es schrieb, liegt in
 * fixtures/write-cii/<Name>.xml.
 */

const sample = sampleDraft();
const [scanner, ...rest] = sample.lines;

export const comparisonDrafts: { name: string; title: string; draft: InvoiceDraft }[] = [
  { name: "regular", title: "regulär, zwei Steuersätze, Zeitraum, IBAN und BIC", draft: sample },
  {
    name: "small-business",
    title: "Kleinunternehmer ohne USt-IdNr.",
    draft: { ...sample, taxMode: "small-business", seller: { ...sample.seller, vatId: undefined } },
  },
  { name: "single-day", title: "ein Tag der Leistung", draft: { ...sample, serviceTo: "2026-10-01" } },
  {
    name: "no-bank",
    title: "ohne Konto, Notiz mit Sonderzeichen, leere E-Mail",
    draft: {
      ...sample,
      note: 'Danke <3 & "bis" bald',
      seller: { ...sample.seller, email: " ", iban: undefined, bic: undefined },
    },
  },
  {
    name: "zero-rate",
    title: "Position zu 0 %, Käufer mit USt-IdNr. und E-Mail, Leitweg-ID, eigener Verwendungszweck, ohne BIC",
    draft: {
      ...sample,
      buyerReference: "04011000-12345-34",
      paymentReference: "Kunde 4711",
      buyer: { ...sample.buyer, vatId: "DE 987 654 321", email: "einkauf@musterhandel.example" },
      seller: { ...sample.seller, bic: undefined },
      lines: [
        ...sample.lines,
        { description: "Fachbuch", quantity: 1_000_000, unit: "H87", unitPrice: 45_000_000, taxRate: 0 },
      ],
    },
  },
  {
    name: "no-dates",
    title: "ohne Leistungsdatum und Fälligkeit",
    draft: { ...sample, serviceFrom: undefined, serviceTo: undefined, dueDate: undefined },
  },
  {
    name: "service-from-only",
    title: "nur Beginn der Leistung, ohne Ende",
    draft: { ...sample, serviceTo: undefined },
  },
  {
    name: "abroad",
    title: "Käufer in Österreich, BIC klein und mit Leerzeichen",
    draft: {
      ...sample,
      buyer: { ...sample.buyer, city: "Wien", postcode: "1010", country: "AT", vatId: "ATU12345678" },
      seller: { ...sample.seller, bic: " byla dem1 001 " },
    },
  },
  {
    name: "not-xml-chars",
    title: "Zeichen, die XML 1.0 nicht kennt",
    draft: {
      ...sample,
      note: "Gruß\uD800",
      lines: scanner ? [{ ...scanner, description: "Zeile\u000Bzwei\u0000\u{FFFF}" }, ...rest] : rest,
    },
  },
];
