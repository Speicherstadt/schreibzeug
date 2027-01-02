---
title: "Create ZUGFeRD e-invoices"
description: >-
  Turn an invoice written as a text document into a ZUGFeRD e-invoice, a PDF with XML inside, and
  see what Schreibzeug reads and checks for you.
---

# E-invoices { #e-invoices }

A ZUGFeRD invoice is a PDF for people with the invoice for machines attached as XML. Since 2025 German
businesses must be able to receive e-invoices; from 2027 the larger ones, and from 2028 the others, must also
send them ([§ 27(38) UStG](https://www.gesetze-im-internet.de/ustg_1980/__27.html)). Small businesses have an
exemption ([§ 34a UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__34a.html)).

Schreibzeug creates them from a text document and [shows received ones](pdf.md#e-invoices-zugferd).

## Make one from your invoice { #making-one-from-a-word-invoice }

1. Open your invoice (.docx). The built-in invoice [template](files.md#templates) fits.
2. Choose **File → As e-invoice (ZUGFeRD)…**.
3. **Check and complete** the data that was read from the document. Make sure the unit prices are **net**: not every gross price is recognized.
4. Choose **Create e-invoice**. It downloads `<Name> (E-Rechnung).pdf`.

The XML contains what is in the dialog, not what is on the page. Totals appear once every line item has a quantity, a
price and, except for small businesses, a VAT rate. If a total in the document differs from the sum of the line items,
the dialog says so. **Remember in this browser** keeps your company's details.

## What is read, and what stays empty { #what-is-read }

Schreibzeug reads invoices arranged the usual German way (DIN 5008): seller, buyer, number, dates, line
items, VAT rate, tax numbers, IBAN and BIC.

It rather leaves a field empty than guesses. Fill in:

- **Unit prices** that do not match quantity and line total, or that include VAT.
- **The VAT rate**, if the document names several or a foreign one. If it names none, the dialog starts with 19 %.
- **The country** of the buyer and seller; it starts as Germany.
- **For a small business** (§ 19 UStG) no rate is needed.
- **A quantity of 0** is not accepted. Without an IBAN the invoice carries no payment instructions.

The exact rules: [how the invoice is read](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/e-invoice-internals.md).

## Not possible to create yet { #not-yet }

- Credit notes and corrections
- Allowances, charges and down payments
- Currencies other than the euro
- XRechnung (for public-sector buyers) and UBL

## Checked against the rules { #checked-against-the-rules }

The XML follows EN 16931. Automated tests check the created PDFs with the Mustang and KoSIT validators
([details](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/e-invoice-internals.md#checked-against-the-rules)).
