---
title: "Edit, fill in and sign PDF files"
description: >-
  Fill in forms, add notes, sign, black out text and rearrange pages of a PDF in your browser.
  Includes text recognition for scans and PDF/A.
---

# PDFs { #pdfs }

Open a PDF like any other file: it shows in the browser, you work in it and save it back as a PDF.
Forms are filled in and notes added; the page content itself stays as it is.

**Jump to:** [fill in forms](#typing-into-forms) · [annotate](#the-tools) · [sign](#signing) ·
[collect signatures](#signatures-from-others) · [black out text](#redacting) ·
[pages](#pages-between-files) · [search](#search) · [scans](#text-recognition)

## Fill in a form { #typing-into-forms }

!!! warning "Before you fill in"
    - **Form scripts do not run:** calculated or formatted fields show their raw value. The PDF keeps the scripts.
    - **Special characters:** while their font loads, keystrokes can get lost. Check what you typed.
    - **Wait for “Saved” before you leave:** if a font does not load, text still waiting is not saved.

1. Click a field and type. Check boxes, buttons and lists take effect with the click.
2. Leave the field.
3. **Save** (Ctrl+S) or wait: the editor saves on its own, but not while you are typing in a field.

Every save is a new version. **File → Download** downloads the PDF, **Print** prints it.

## Notes, markers and drawing { #the-tools }

- **Mark text:** highlight, underline or strike it through.
- **Draw:** freehand, rectangle, ellipse or line.
- **Write on the page:** a text box, or a note that appears in the comments panel.
- **Undo and redo** work as usual.

A click on a link opens web and mail addresses in a new tab; other addresses open nothing.

A resolved mark or shape without answers is open again after reopening.

??? note "Stamps from other programs"
    A stamp without a stored appearance can lose its place and size when you save.

## Black out confidential text { #redacting }

!!! warning "An attached e-invoice is not blacked out"
    Redaction works on the page. The XML attached to a ZUGFeRD PDF may still contain the data (names, IBAN,
    amounts): do not share such a file.

1. Choose **Redact → Mark areas** and draw boxes.
2. Choose **Apply redactions**. What lies beneath them is removed from the page.
3. Share the result as a **new file**: download it or use *Pages → Save as new PDF*.

!!! warning "Older versions keep the original"
    The versions of the file from before still contain the blacked-out text, and anyone who may open the
    file can open them. Never share the file itself: share a new one.

## Rearrange pages { #pages-between-files }

In the **Pages** menu you can rotate, insert blank pages and delete pages. The last page cannot be deleted.

- **Append PDF…** adds the pages of a PDF from your computer at the end, with their forms and notes.
- **Save as new PDF** saves the selected pages next to the file, as “\<Name> – Pages 1–2.pdf” (in “My files” if the folder is not yours).

In a PDF from another program, accented characters such as “ä” in notes, field values or the title can come out
garbled in that new file. Check it before you send it.

Rotate and delete act on the pages selected in the thumbnails, otherwise on the page you see.

!!! warning "A deleted page can stay in the file"
    Undoing an appended PDF while others edit can remove the pages but keep their content in the file, unseen. The
    same goes for deleted pages. To share without it, use **Save as new PDF**.

## Sign a PDF yourself { #signing }

Choose **Annotate → Sign…**, draw your signature with mouse, pen or finger, and move or resize it on the page.
You can reuse the last one; it is kept only in this browser.

There is no image upload: you draw it. It is a signature to look at, not a digital signature.

### Sign with your certificate { #digital-signatures }

1. Choose **Annotate → Sign digitally…**.
2. Pick your certificate file (.p12 or .pfx, with an RSA key) and enter its password.
3. The signed PDF is saved as a new version, and everyone who is connected gets it.

The certificate never leaves your browser. This is **not** a qualified eIDAS signature. Once you change a signed
PDF and save it, its signatures no longer cover the whole file; after applying redactions they are invalid.
Schreibzeug warns you when you change it, and once it is saved, none shows as valid above the pages. If someone else
changes it while you have it open, you see that right away too. Signature fields still waiting to be signed stay in
the file.

??? note "Which PDFs cannot be signed"
    Encrypted PDFs, PDFs certified so that no change is allowed, and some damaged or unusually built
    files. If someone else changes the PDF while you sign it, nothing is saved: look at the change, then sign again.

When you open a signed PDF, Schreibzeug shows above the pages who signed and when. Each signature is shown as
valid, invalid, or not covering what was added later (at most 32 are checked).

It does not check the chain of trust, so a self-signed certificate confirms no name. It also checks no timestamp.

Several people can sign one after another. An earlier signature does not cover what came later, and Schreibzeug
does not check whether later changes only added signatures.

## Ask others to sign { #signatures-from-others }

The owner of a PDF on a server can ask up to 10 people to sign, without accounts. Each gets a link
of their own; the file itself can go on being edited.

1. Choose **Annotate → Request signatures…**.
2. Add each person's name and click on the page to place their fields (up to 20 each). An email address is optional; it
   appears beside the name in your list, and the link can go there.
3. Optionally choose **Sign in order, person 1 first**. Later signers cannot sign before their turn, but can decline.
4. Choose how long it holds: 1, 7 or 30 days. Then **Request signatures**.
5. **Copy each link and send it yourself,** unless Schreibzeug [sends them by email](#links-by-email). If you
   pass them on, tell each person when it is their turn.

Once everyone has signed, the result is a new file beside the original, “\<Name> (unterschrieben).pdf”, with an
[audit report](#audit-report) at its end.
If someone declines, the request ends for everyone; if they gave a reason, it is under their name in your list. You
can cancel an open request. A link stops working once the person has signed or declined, the request has ended or run
out, or the file is in the trash.

**Download as signed so far** in the list gives you the PDF with the signatures collected, also after a request
has ended.

Changes not yet saved are saved first, and the request freezes that version. The preview in the dialog shows no
form fields or notes. If the file was saved from outside meanwhile, open it again.

If the server cannot sign, for example because its certificate has expired, nothing is recorded: the
person can try again later with the same link.

![The dialog “Request signatures” in the PDF editor: a request with its state and the link for the person to copy](screenshots/signature-request-light.png#only-light){ width="1280" height="800" loading="lazy" }
![The dialog “Request signatures” in the PDF editor: a request with its state and the link for the person to copy](screenshots/signature-request-dark.png#only-dark){ width="1280" height="800" loading="lazy" }

The signer needs no account: the link shows who asks, the PDF and their fields. They sign or decline, with a
reason if they like. You can read it, the other signers cannot, and it is not in the log or the PDF; whoever runs the
server can read it in the database. Earlier signatures are in the PDF, with each signer's name. A link allows ten
attempts a minute.

![The page behind a link to sign: who asks, the pages with the person's fields, sign or decline, and the PDF beside it](screenshots/signing-light.png#only-light){ width="1280" height="800" loading="lazy" }
![The page behind a link to sign: who asks, the pages with the person's fields, sign or decline, and the PDF beside it](screenshots/signing-dark.png#only-dark){ width="1280" height="800" loading="lazy" }

### Links by email { #links-by-email }

If whoever runs the server [set up a mail server](server-setup.md#email), **Send the links by email** is switched on for
a new request. Everyone with an address gets their link from Schreibzeug, with your name, the file name and the deadline.
You do not see that link.

- **Email sent** means the mail server accepted it, not that it arrived. **Email not sent:** try **Send again**.
- **Send again** sends the same link, for example as a reminder.
- **In order,** each person gets the email only when it is their turn.
- **If sending keeps failing** or an address is wrong, cancel the request and create a new one, without sending if need be.
- **Without an address,** you get the person's link to pass on as before.
- **Switch it off** to pass on all links yourself or to have someone [sign on your device](#signing-on-this-device).

The server sends at most 50 emails per account in 24 hours. Inside [Kontext](kontext.md#signature-requests) the choice is
not there.

### Who did what: log and audit report { #audit-report }

**Log** under a request shows when it was created, when the mail server accepted an email with a link, and when it was opened, signed, declined, cancelled or ran out, with checksums
(SHA-256), and with IP addresses if whoever runs the server [turned that on](server-setup.md#signing-log-ip). In the app only the owner of the file sees it; whoever runs the server can read
it in the database.

The **audit report** at the end of the signed PDF lists the same in German and English, without IP or email
addresses, because everyone who gets the PDF can read it; an account without a name shows its address there.
Signers see its pages from the start, with a note that the report follows.

- **Opened** counts the first time per person, and separately the first time in your own browser. The page to sign lists what is stored, who can see it, for how long, and what ends up in the PDF.
- **“In the browser of the requester at the time”** means the browser was signed in to the account that then owned the request, as when someone signs on your device.
- **The PDF was digitally signed before you asked?** It stays as it is, and the report is a file of its own beside it, “\<Name> (Prüfbericht).pdf”.
- **Letters the report cannot show**, such as Chinese or Hebrew, appear as their code, such as `[U+738B]`.
- **The PDF editor** lists the report among the comments too, so screen readers can read it.

### Sign on your own device { #signing-on-this-device }

!!! warning "Your session stays open"
    Your editor stays open behind the signing page, so whoever holds the device can reach your files. Hand it
    over only for signing, and close the new tab once it says “Signed”.

For a customer who signs on the spot, choose **Have them sign here** next to their name.

### What a signature proves { #server-signature }

It is a **simple** electronic signature ([eIDAS](https://eur-lex.europa.eu/eli/reg/2014/910/oj), Art. 3(10)).
It does not replace written form ([§ 126 BGB](https://www.gesetze-im-internet.de/bgb/__126.html)), which
takes a qualified electronic signature ([§ 126a BGB](https://www.gesetze-im-internet.de/bgb/__126a.html)).

- **Later changes show.** After every signature the server signs the PDF, so changed bytes make it invalid.
- **Additions** leave it valid, but readers report that it no longer covers the whole file.
- **It is not proof of identity.** The name is the one you typed, and you hold every link you pass on yourself. A link
  sent [by email](#links-by-email) shows only that someone could read that mailbox; you typed that address too.
- **The time** is in the audit report, by the server's clock, and in the signature's data, where a [timestamp service](installation.md#settings-server) can confirm it.
- **The certificate is the server's.** A self-signed one shows as an unknown identity ([Certificate](server-setup.md#signing-certificate)).

## Search { #search }

**Ctrl+F** finds text; there is no replace in a PDF.

- **Not found:** text in form fields and notes, and scans without [recognized text](#text-recognition).
- **Long PDF:** the bar can say “No matches” while the text is still being read. Keep it open and wait.
- **Rotated page:** a match can stay out of view.

## Make scans searchable { #text-recognition }

Open a scanned PDF and choose **Recognize text** above the pages, or **Pages → Recognize text (OCR)…**.
German and English are recognized on your computer; nothing is sent elsewhere. The page looks as
before, pages with text stay untouched, and the result is a new version. Characters outside Western European
writing become “?”.

A digitally signed PDF is not changed, because that would break the signature.

## Download for archiving { #pdfa }

**File → Download as PDF/A** gives you a PDF/A-2 with your changes; the saved file stays as it is. The copy is
drawn anew and holds no digital signature any more.

Text in some fonts can no longer be searched or copied: standard fonts the original leaves out, such as Helvetica,
Times or Courier, and embedded Type 1 and CFF fonts, which LaTeX and Acrobat Distiller often write. Where such text is
drawn with an outline, for instance as artificial bold, it is missing in the PDF/A. Look through the PDF/A before you
delete the original.

Up to version 0.1.41 such text could turn into wrong characters. Check PDF/A files made or archived from PDFs with
them, and keep the originals until then.

## E-invoices in PDFs { #e-invoices-zugferd }

A ZUGFeRD, Factur-X or XRechnung invoice can travel inside a PDF as XML. Schreibzeug shows a card
above the pages: sender, recipient, amounts and due date. **Details** adds IBAN, payment reference, VAT ID,
service period and line items. UBL invoices are read too.

- **Download XML** gives your accounting software the data as it is.
- The card shows what the XML says, not the page. Changing the PDF does not change the invoice data.

To create one, see [E-invoices](e-invoice.md).

## Copy, paste and editing together { #copying }

- **Form fields and text boxes take plain text.** In a single line, line breaks become spaces.
- **Password fields** give nothing to copy.
- **Marks** (highlight, underline, strike through) are not copied.
- **A field with a character limit** keeps the beginning of a longer text.
- **Several people** can fill in and annotate the same PDF. If two fill the same field at once, the last value to reach the server wins. Text you are typing also replaces a value someone else filled in.

## On a phone { #on-a-phone }

Held upright, the pages use the full width and the thumbnails are hidden. Rotate and delete act on the
page you see.

How it works inside: [PDF editor](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-editor.md), [signatures](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-signatures.md) and
[editing together](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-together.md).
