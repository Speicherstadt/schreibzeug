---
description: >-
  E-invoices in Schreibzeug: read ZUGFeRD invoices in PDFs and create one from an invoice written
  as a text document, checked against the rules.
---

# E-invoices { #e-invoices }

Since 2025, German businesses must be able to receive e-invoices; from 2027 the larger ones
and from 2028 all of them must also send them. A ZUGFeRD invoice is both at once: a PDF for
people, with the invoice for machines as attached XML. Schreibzeug reads them
([PDFs](pdf.md#e-invoices-zugferd)) and creates them from a text document.

## Making one from a Word invoice { #making-one-from-a-word-invoice }

“File → As e-invoice (ZUGFeRD)…” in the text editor opens a dialog with the invoice's data,
read from the document: number, dates, seller and buyer, the line items, the
VAT rate, the bank details. The person checks and completes them; “Create e-invoice” downloads
`<Name> (E-Rechnung).pdf`.

What happens, in `apps/web/src/editor/use-e-invoice.tsx`:

1. The document as it is now (`editor.save()`, the .docx) is read as text:
   `packages/ooxml` `docxContent` returns its paragraphs and tables, with headers and footers.
2. `packages/einvoice` `draftFromDocument` reads the invoice from this text, the way German
   invoices arrange it and Schreibzeug's invoice template has it (DIN 5008): the
   sender line above the address field is the seller, the address field the buyer,
   “Rechnungsnummer”, “Rechnungsdatum”, “Leistungszeitraum” and “bis zum …” (invoice number,
   invoice date, service period, due by) the details, the first
   table with a description and a price column the line items (without their total rows),
   “Umsatzsteuer 19 %” the rate (and “§ 19 UStG” a small business without VAT),
   “Steuernummer”, “USt-IdNr.”, “IBAN” and “BIC” in the footer the seller's. A template's
   placeholders (“[Nr.]”) count as empty. What isn't found, or can't be read as one amount in euros
   (“1o0”, “50 – 80 €”, “1,234,567”, “50,00 €-”, “35 ct”, “10 %”), stays empty for the dialog, with these exceptions:
    - A unit price that is missing or can't be read is calculated from the line's total, if that and the
      quantity can be read and the result gives the same total again to the cent. One that only has more
      than six decimals stays empty.
    - A unit price that doesn't fit the line's total stays empty (quantity × price differs by a cent or more,
      as with “5,00 € je Hundert”, “Preis je 100 Stück” or a discount per line). After “Create e-invoice” the
      message at the field names the price, the total and the quantity, until something is entered. Which of
      them is right isn't guessed. Without a net total in the line there is nothing to compare, and the price
      is taken as it is.
    - The line's total is a net amount: a “Netto” column goes before “Gesamt”, and columns with the VAT
      (“USt-Betrag”, “zzgl. USt-Betrag”), a gross amount (“Brutto”, “Gesamt inkl. MwSt.”), a discount
      (“Rabattbetrag”), a weight or hours don't count. With only a gross amount and no unit price, the price stays empty. “Netto” is the
      unit price if quantity × “Netto” gives exactly “Gesamt”.
    - A price with VAT stays empty, because net amounts can't be calculated from rounded gross prices to the
      cent: a heading with “brutto” or “inkl. MwSt.”, or a sentence that says it of the prices (“Alle Preise
      inkl. MwSt.”, “Im Preis ist … enthalten”) unless the heading says “netto”, or a line whose quantity ×
      price gives exactly its gross amount. “brutto” in a cell alone isn't recognized. A net price column
      beside it is taken instead. For a small business (§ 19 UStG) and at a rate of 0 % the price is taken as
      it is.
    - “Gesamtpreis” is the total of a line, not its unit price.
    - No quantity and a flat rate count as one.
    - Where the document names no VAT rate, the dialog starts from 19 %. One it names applies to every line
      item without a rate of its own, but only a German one (19 %, 7 % or 0 %) that is the only one in the whole
      document, and 7 % or 0 % only if it is clearly the VAT's (“Umsatzsteuer: 7 %”, “USt (7.0 %)”, “zzgl. 7 %
      USt”). Otherwise the rate stays empty: with several rates, one from another country, “ermäßigt”, another
      percentage right beside the word for VAT (“Rabatt 10 % (USt 19 %)”), or 7 % that may be something else
      (“Provision zzgl. USt 7 %”). Asking once too often is better than a wrong rate nobody notices. A discount
      that says so (“zzgl. MwSt. 2 % Skonto”) doesn't count.
    - A line item's own rate comes from a column such as “USt”: a cell with a percent sign, or a number
      without “€” under a heading such as “USt %” or “USt-Satz”. Under “USt 19 %”, “Umsatzsteuer” or
      “USt-Betrag”, numbers without a percent sign are amounts, so the document's rate applies.
    - A small business is recognized by “Kleinunternehmer” or by
      [§ 19 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html), alone or with paragraph 1 or 4
      (“§ 19 Abs. 1 Satz 1 UStG”, “§ 19 (1) UStG”); paragraph 4 extends the exemption to businesses from other
      EU countries. The other paragraphs and “§ 19a UStG” don't count, nor does a sentence that says the rule
      doesn't apply (“kein Kleinunternehmer”, “§ 19 UStG findet keine Anwendung”, “Verzicht auf die
      Kleinunternehmerregelung”).
    - For a small business the rate stays empty, to be entered by whoever switches to regular VAT.
    - The country isn't read: it starts as Germany, the seller's as remembered.
3. The dialog (`e-invoice-dialog.tsx`) shows this as a form and calculates the totals the way the
   XML will have them. If the document names a total (“Rechnungsbetrag”) that differs from the sum
   of the line items, it says so: the e-invoice contains the line items as they are in the dialog,
   and a recipient's software checks the XML, not the page. `draftProblems` names
   what an invoice needs under EN 16931 and what is missing, before anything is created, and which
   fields it is about: after “Create e-invoice” those are marked, the messages are below their part of
   the form, and the focus goes to the first, with its message in view where both fit. What belongs to
   no field (such as an invoice without line items) is at the bottom. A quantity, a unit price or,
   with regular VAT, a VAT rate that is empty or can't be read (“abc”, “1o0”, “,50”, or more than six
   decimals in a price or quantity) is marked too: it never
   counts as 0, and until it is corrected the dialog shows “–” instead of the sums and doesn't compare them
   with the document's total. An entered 0 is accepted as a price or a rate, but not as a quantity.
   The seller's details can be remembered in the browser for the next invoice (localStorage).
4. `facturXml` writes the invoice as Factur-X / ZUGFeRD 2 in the EN 16931 profile (“COMFORT”):
   it translates the draft into the EN 16931 invoice model of `@speicherstadt/einvoice`
   (`factur-x.ts`), and the package's `ciiXml` writes UN/CEFACT CII D16B from it, as it does for
   Haben. The unit price and the quantity keep up to six decimals (EN 16931 sets no limit for them, see
   [XRechnung 3.0.2](https://xeinkauf.de/app/uploads/2024/07/302-XRechnung-2024-06-20.pdf), 8.8 and 8.10;
   more is refused, not rounded), and each line's amount is rounded to cents (BR-DEC-23). From there on the
   amounts are calculated in cents as whole numbers, the VAT once per
   rate from its taxable amount (BR-CO-17). Regular VAT is category S (Z at 0 %);
   a small business is E with the exemption reason that § 19 UStG requires, and its
   tax number becomes the seller's identifier where there is no VAT ID (BR-CO-26). The payment
   is a SEPA credit transfer (code 58) to the IBAN with the invoice number, or the payment
   reference given, as remittance information; without an IBAN there are no payment
   instructions and no remittance information. The business process (BT-23) is PEPPOL BIS
   Billing 3.0.
5. The document is exported as PDF/A ([PDF/A](pdf.md#pdfa)), and `zugferdPdf` turns it into a
   ZUGFeRD invoice with pdf-lib: `factur-x.xml` attached with `/AFRelationship /Alternative` and
   listed in the catalog's `/AF`, the XMP metadata rewritten to PDF/A-3, with the
   Factur-X properties (`fx:DocumentType` INVOICE, `fx:ConformanceLevel` EN 16931) and the
   PDF/A extension schema that declares them, unfiltered, and the info dictionary to match.
   Producer and Creator are “Schreibzeug”.

Not yet: credit notes and corrections (a negative total is rejected), allowances and
charges (a line item with a negative price, which BR-27 forbids, is rejected), down payments,
currencies other than the euro, XRechnung (the CIUS for public-sector buyers) and UBL.
`@speicherstadt/einvoice` writes both, but XRechnung also needs the seller's contact with name and
phone (BR-DE-2, BR-DE-5, BR-DE-6), which the draft doesn't have, and always a buyer reference such as the
Leitweg-ID (BT-10, BR-DE-15) and payment instructions (BR-DE-1).
That is what Haben, the accounting app, writes; Schreibzeug turns a document into an invoice.

## Checked against the rules { #checked-against-the-rules }

When this was written, the XML was checked against the CII schema and the EN 16931 business rules
from the CEN validation artifacts (ConnectingEurope/eInvoicing-EN16931: `cii/schema`,
`cii/xslt/EN16931-CII-validation.xslt`, run with SaxonJS): the sample invoice from
`packages/einvoice/test` with regular VAT at two rates, as a small business, with a
single service date, without a bank account, with a line item at 0 % and a note, and the invoice
the E2E test creates, passed without a single failed assertion. In the CI, the
`einvoice` job runs Mustang's validator (ZUGFeRD/mustangproject, the open-source library for
ZUGFeRD) on the PDFs that `e2e/e-invoice.spec.ts` and `e2e/e-invoice-price.spec.ts` create: XML schema and rules, and the
PDF/A-3 with veraPDF. Then the KoSIT validator (itplr-kosit/validator with the XRechnung
configuration, scenario “EN16931 (CII)”: schema and EN 16931 rules) checks the XML from these PDFs;
its report is kept when the job fails.

## Tests { #tests }

`packages/einvoice/test`: the totals and their rounding, the XML read back with the reader, the
XML compared with what Schreibzeug wrote itself before it used `@speicherstadt/einvoice`
(`fixtures/write-cii`; the only differences are BT-23 and no remittance information without an
IBAN), the checks, reading documents (the filled-in template, a small business's invoice with its bank in
the footer, a document that isn't an invoice), German
numbers and dates, and the ZUGFeRD PDF (attachment, `/AF`, XMP, info).
`packages/ooxml/test/docx-text.test.ts`: paragraphs, tables, nested tables, deleted
text, field codes, non-breaking hyphens and the minus of the font Symbol, headers and footers. `e2e/e-invoice.spec.ts` opens `test-files/rechnung.docx` (the
filled-in invoice template), checks what the dialog read, completes it, downloads the invoice
and reads it back; a second test opens a document that isn't an invoice and
checks what the dialog says is missing. Others make fields wrong and check that these are marked (in
forced colours, too), described by their message and reached by the focus, that no sum is shown while a
number can't be read, that the focus stays at the line items when one is removed, and that dates are whole on
a phone. `e2e/e-invoice-price.spec.ts` makes an invoice with a unit price below a cent.
