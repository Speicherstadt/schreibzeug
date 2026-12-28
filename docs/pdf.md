---
description: >-
  PDFs in Schreibzeug: fill in forms, annotate, sign, redact and rearrange pages in the browser,
  with text recognition, PDF/A and editing together.
---

# PDFs { #pdfs }

Schreibzeug opens a PDF in the engine's PDF editor, in the browser, without a Document Server, and
saves it back as a PDF. What you can do with it: search its text, fill in forms, add notes and
text boxes, mark up text (highlight, underline, strike through), draw freehand and
shapes, sign, permanently redact areas, rotate, insert and
remove pages, append another PDF, save pages as a PDF of their own, print and download.
How the engine reads and writes the file is described under [The engine](engine.md#pdfs).

On a phone held upright, the pages get the full width of the screen: the
page thumbnails beside them go away (a media query in
`engine/frame/editor/pdf/main/index.html`, below the width the app
assumes for a phone, `apps/web/src/editor/use-mobile-view.ts`), and rotating or removing a page acts on
the visible page.

A PDF opens with its widest page filling the frame, less a margin. A fitted zoom, to the width or to the
whole page, never goes below 5 % (`packages/editor-core/src/pdf-zoom.ts`), also in a frame that is almost all
margin, such as beside the comments on a phone: the engine throws when it draws form fields or notes on a page
without size. Zooming out below 50 % ends at the zoom that fits the whole page.

## Opening and saving { #opening-and-saving }

A PDF opens like any other file: from the file list to `/edit/:id`, where the
editing page picks the PDF view (`apps/web/src/editor/pdf-view.tsx`).
`packages/editor-core` `openPdfDocument` (`src/pdf.ts`) hands the editor the file's own
bytes; there is no conversion. On save it asks the editor for its changes
since opening and has x2t write them into this file (`savePdf`); so every save is
a whole PDF and a new version on the server, as with Office files. A PDF without
changes is saved as it is. Saving leaves the form field or text box being typed into (`CHtmlPage.Save` →
`BlurActiveObject`), so while a form's text field or combo box or a text box annotation is active for
typing (`isTyping`), this person's editor does not save on its own; it saves once the field or box is
left. “Save” and Ctrl+S do not wait for that and end the typing, once the font of the text is there
([Copying and pasting](#copying)); a word that an input method has not confirmed yet is
taken over first (`finishWordBeforeSave` in `src/pdf-keyboard.ts`). With two people, the engine does not
take over a word from an input method, confirmed or not, when a form field is left; `keepComposedWord` has
it entered like typed text, as with one person. While the engine waits for the relay, or when
someone joins in the middle of the word after the undo of a note, the word stays as it is, without the
check of the field's length. A check box, button or
list is taken over on the click and does not hold the save back. “File → Download” downloads this PDF;
“Print” prints it through the browser, as with Office files
([Engine](engine.md#pdf-and-printing)).

In a PDF from another program, a note or reply may lack its text, its date or the end of the date
(ISO 32000-1, Tables 164 and 170, 7.9.4), and a reply may answer another reply (`IRT`, Table 170). The
engine alone stops reading at a reply without a date down to the second and at an answered annotation
without a text; it skips a reply to a reply, or one that stands before what it answers, and the next save
deletes it from the file. `src/pdf-replies.ts` attaches every reply to the top annotation of its thread,
takes a missing text as empty, completes a partial date with the defaults of 7.9.4 and leaves a missing
one empty (`pdf/src/document.js` `private_AddAnnotsByInfo`, `ReadAnnotReplyJSON`; `pdf/src/viewer.js`
`Save`); `e2e/pdf-foreign-replies.spec.ts` checks it.

If one detail of an annotation makes the engine fail, it stops reading, and the list would be missing every
comment. `src/pdf-unreadable.ts` reads that annotation again without this detail (`pdf/src/document.js`
`ReadAnnotFromJSON`). Two such details are known: line endings (`LE`) on a polygon, which Table 178 has for
polylines only, and a link to a page that does not exist. The save leaves both in the file. Some
of these links already stop the engine before that, while it takes the annotations out of the file; then the list
stays empty. If that happens only on saving, when the engine compares the file with the document (`pdf/src/viewer.js`
`Save`), what it read on opening counts. After 1000 annotations read again it gives up, so that a small file cannot
hold up the tab; the list is empty then, too. A stamp without an appearance that the engine wants to draw anew but cannot (`CreateStampRender`) is
read without a drawing and stays in the file as it is until someone changes it. The engine writes every other stamp
without an appearance anew on save, and unless its `OMetadata` has an `InRect`, it loses its place and size there.
`e2e/pdf-unreadable-details.spec.ts` checks it.

A polygon or polyline without a whole point (`Vertices`, required by Table 178) stops the engine while
drawing (`pdf/src/annotations/polygon.js`, `polyLine.js` `RefillGeometry`), and the PDF does not open.
`src/pdf-shapes.ts` gives it one point at the corner of its frame, so that its comment is listed and stays in
the file. If the shape has an appearance stream (`AP`), that is what one sees, and the shape stays in the file as it is
until someone changes it; otherwise nothing is drawn, and the save writes that point too (`base.js`
`IsNeedWriteOnSave`). A cloudy border (`BE`) fails on a repeated first point as well (`circle.js`
`generateCloudyGeometry`), so repeated points are left out. Its strength (`I`)
is optional; with none, the engine never finishes drawing a polygon or rectangle, so it is read as 0.5.
`e2e/pdf-foreign-shapes.spec.ts` checks it.

When someone deletes the comment on a marker or shape, the engine leaves its text out of the save, and the old
one stayed in the file (`pdf/src/annotations/base.js` `RemoveComment`, `WriteToBinaryBase`).
`src/pdf-removed-comments.ts` writes an empty text over every one that is still in the file, also on pages someone else
has appended, and takes a shape with an empty text for one without a comment; `e2e/pdf-removed-comments.spec.ts` checks it.

## Annotating, not designing { #commenting-not-designing }

The editor opens in annotation mode, the way web-apps opens a PDF (`pdfeditor` `Main.js`:
annotate, `asc_setRestriction(View)`). In it, forms are filled in, annotations added
and pages rotated, inserted and removed; the page content and the form's fields stay
as they are. Without it, the editor is the form designer: every field shows its name, and a
click selects the field to move it.

## The tools { #the-tools }

| Tool | Engine call (pdf/api.js) |
|---|---|
| select, move page (hand) | `asc_setViewerTargetType("select" \| "hand")` |
| highlight, underline, strike through | `SetMarkerFormat(ANNOTATIONS_TYPES.Highlight …, true, opacity, r, g, b)`, off: `SetMarkerFormat(undefined, false)`; the engine ends it with `asc_onMarkerFormatChanged` |
| freehand | `asc_StartDrawInk(pen)`, off: `asc_StopInkDrawer()` |
| rectangle, ellipse, line | `StartAddAnnot(ANNOTATIONS_TYPES.Square …, pen, true)`, off: `StartAddAnnot("", undefined, false)`; ended: `asc_onStartAddShapeChanged(false)` |
| text box | `AddFreeTextAnnot(FREE_TEXT_INTENT_TYPE.freeText)` on the visible page; the document gets the focus, so typing goes into the new box |
| note | `asc_addComment(data)`: the comments panel, as in the other editors; a note is a text annotation on the page being read when it was begun, or on the page that was right-clicked. That also holds after a click on a link, which the engine would otherwise write the text into. The engine would take whatever page lies under the last pointer position; that is often another one once the panel has narrowed the pages, or before anyone has clicked into them (`pdf/src/document.js` `AddComment`, `src/pdf-note-page.ts`) |
| redact | `SetRedactTool(true)` draws boxes; `ApplyRedact()` removes what lies beneath them from the page (`drawingfile.wasm` `RedactPage`), and on save the page is written without it. The older versions of the file still contain the original, and anyone allowed to open the file may open them too ([Files](files.md)): share a redacted PDF as a new file (download it or save the pages separately) |
| rotate, insert, remove pages | `asc_RotatePage(±90, pages)`, `asc_AddPage(position)`, `asc_RemovePage(pages)` after `asc_CanRemovePages`; on the pages selected in the thumbnails (`getSelectedPages`) or the visible page |
| undo, redo | `Undo()`, `Redo()`; `asc_onCanUndo`, `asc_onCanRedo` |

The engine starts with the hand (`pdf/src/viewer.js` `onDocumentReady`), the toolbar with “select”; so
`contentReady` sets “select” when a PDF opens, also when it is only shown and has no toolbar.
While text is marked, the engine scrolls on when the mouse leaves the pages. After a double click it would keep doing
so until the next single click; `src/pdf-autoscroll.ts` lets it scroll only while the mouse button is down.

The answers to a note are annotations of their own in the file. The engine knows a note and its answers by the
id in `UserData`, so `src/comments.ts` hands it back with every change; without it the note would be stored again
as an answer. The engine would number new answers on its own, differently for each person, and could then take
an answer for one that is already there; so a new entry comes with a GUID, which the answer keeps for everyone
(`shareAnswerIds`). It also reads answers without their place on the page and would write them back into its
corner once the thread changes; `keepAnswerPlaces` hands the place over.

The engine keeps whether a note is resolved in the note's own `State`, on a text box, marker or shape in the
`State` of its answers, which it doesn't read back. For “reopened” it sets “Unknown”, which x2t leaves out, so the
old “Accepted” would stay in the file. `src/pdf-notes.ts` reads the answers' `State` and writes “None” instead
(ISO 32000-1, Table 171). A marker or shape without answers has no place for it: resolved there, it is open again
after the next opening.

While a form's text field or combo box or a text box is open for typing, the engine writes into a history of
its own that the others do not get (`pdf/src/document.js` `SetLocalHistory`). `editor-core` therefore
changes and removes comments in the document's history, and “undo” goes on there once nothing typed into
the field is left; when several people edit, it closes a form field for that. What others change
meanwhile stays out of the field's history, and when “undo” closes the field, it shows its value again,
also one that someone else has written into it (`src/pdf-history.ts`).

## Signing { #signing }

“Sign” opens a dialog (`apps/web/src/editor/signature-dialog.tsx`) to draw the
signature with the mouse, a pen or a finger (on a narrow screen the pad is shown smaller and the
points are scaled back to it), or to take the one last used in this
browser (stored as strokes in `localStorage`, only there). The strokes go
onto the visible page as a freehand annotation, sharp at any size, about 6 cm wide (a tall
drawing at most about 3 cm high) in the middle of the visible area, and can be
moved and resized there (`packages/editor-core/src/pdf-signature.ts`). It is
built the way the engine's document builder builds one (`pdf/apiBuilder.js`
`Api.CreateInkAnnot`: annotation properties, a solid border in the width and color of the
pen, `SetInkPoints`), in one step of the history. It is a signature to look at, not a
digital signature with a certificate.

An image of a signature would be an image stamp, but this engine cannot create one:
`CPDFDoc.AddStampAnnot` reads the stamp appearance, which an image stamp lacks, and throws an
error, and with that worked around, the WebAssembly build of x2t hangs while writing the stamp.
So the dialog offers only drawing. On save it still hands x2t the
document's images in “media/” next to the changes file, for changes that refer
to images.

## Digital signatures { #digital-signatures }

“Annotate → Sign digitally…” signs the PDF with the person's own certificate, a
PKCS#12 file (.p12, .pfx) and its password, in the browser; the certificate never leaves it
(PKCS#12, RSA; not a qualified eIDAS signature).
`packages/pdf-sign` does the work, without the engine:

1. `readIdentity` opens the PKCS#12 file with node-forge (RSA keys; a wrong password
   is reported as such) and takes the certificate that belongs to the key, the others unchanged as
   its chain, whatever keys their authorities use.
2. `signPdf` appends an invisible signature field (in an /Annots array of the first page's own,
   for the same reason as [below](#signatures-from-others)) and a signature dictionary
   (`/Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached`, a /Contents of 16 KB of zeros, a
   /ByteRange of placeholders) to the file as an incremental update (ISO 32000-1 7.5.6,
   `src/update.ts`): the new and changed objects, a cross-reference section for just them in the
   kind of the section startxref points to (a table or a cross-reference stream,
   7.5.8.1) and a trailer with the entries of the previous one, a new /Size, /Prev and a new second
   half of /ID (14.4); /XRefStm and the entries only a cross-reference stream has are not carried
   over. New objects are numbered from the previous /Size on, never above it; an update that would
   go past 8,388,607 indirect objects (Annex C, Table C.1) is refused. The bytes before stay as they
   are. It then fills in the byte range around /Contents and a
   detached CMS signature over those bytes (12.8; `src/cms.ts`). It is a PAdES signature of level
   B-B ([ETSI EN 319 142-1](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.02.01_60/en_31914201v010201p.pdf),
   6.3): SHA-256 with RSA, content type, message digest and the hash of the certificate
   (signing-certificate-v2, RFC 5035) as signed attributes, the claimed time in /M and not in the
   signature. With a timestamp (`src/timestamp.ts`), as [the server](#server-signature) can add
   one, it is level B-T.

    It refuses:

    - an encrypted PDF;
    - one certified so that no change is permitted (DocMDP with P 1, 12.8.2.2); P 2 and 3 permit
      signing;
    - one in which an object its cross-references point to is not, byte for byte, the one pdf-lib
      read, streams included, or lies at or beyond /Size (`src/xref.ts`). pdf-lib takes the last
      copy in the file, readers follow the cross-references; otherwise the update could rewrite and
      sign something no reader showed before. What pdf-lib read beyond that, no reader reaches, so
      it is dropped. Where it reads the structure of a table (subsection headers, the trailer), it
      skips comments as a reader does (7.2.3);
    - for the same reason, one a reader could enter elsewhere than through the last startxref: a
      header not at byte 0 (7.5.2), anything but white space after the last %%EOF (7.5.5), and a
      file a reader could read as linearized from somewhere else than startxref. Poppler does that
      when the first object has /Linearized and its /L, an integer, equals the file length
      (`Linearization.cc`, `PDFDoc.cc` in poppler 24.02): it then reads the cross-references right
      after the first “endobj” in the first 1024 bytes, found without its lexer; without one there
      it starts at byte 0, fails and rebuilds the cross-references from the last copy of each object
      (`PDFDoc.cc` 2023–2052, `XRef.cc` 285–310). So the PDF is refused if startxref points
      elsewhere than behind that “endobj”, or there is none, and the file carries its length as a whole
      number the way Poppler reads /L: after white space or a delimiter, with an optional “+” and
      leading zeros, not followed by a digit or a point (a point makes a real, which
      `Dict::lookupInt` does not take; a minus in the middle ends the number). What stands after
      that “endobj” and whether there is a /Linearized are not looked at. A freshly linearized PDF
      has its startxref there (F.3.11) and is signed; one with an update appended has an /L that no
      longer matches and is signed too. The same check runs on the result of every incremental
      update before it is returned (`appendUpdate`, signing and a
      [drawn signature in fields](#signatures-from-others) alike), since its length can be worked
      out in advance and an /L could match only then; the
      numbers in /ByteRange do not trigger it, each is smaller than the length. The price: a PDF whose length happens to stand in it as
      such a number is refused as well, with a message of its own. An estimate: none of 600 signed
      variants of the files in `test-files` (each signed with 100 reasons of different length, as
      written and with object streams), 100 of a 400-page file made with pdf-lib and 300 unsigned
      files of different size made with pdf-lib was refused on signing again or for the first time.

    What this does not cover:

    - a reader that parses broken syntax differently from pdf-lib (both views here come from
      pdf-lib's parser);
    - a reader older than PDF 1.5 that ignores /XRefStm (7.5.8.4);
    - a reader's own repair of a file it considers damaged, including Poppler's, which then reads
      the linearized cross-references for any positive /L (`PDFDoc.cc` 254–259, 706–716);
    - other readers' rules for linearized files: only Poppler's were rebuilt and tried; Acrobat,
      pdf.js and the engine were not;
    - an /L that matches the file length only after a later change by another program: the check
      looks at the file before and right after signing, not at what comes after.

3. The PDF view saves the signed PDF as the newest version and opens it. An unsigned PDF is
   signed as the engine saves it; a signed one as it was opened, because the engine would write it
   anew and break its signatures. If a signed PDF was changed since it was opened, it is not
   signed again.

`checkSignatures` reads every signature of a PDF: the digest of the byte ranges against the signed
message digest, the RSA signature over the signed attributes with the certificate the
signature names (if a signed attribute holds a certificate's SHA-256, it has to be that one), and
whether the ranges reach the end of the file. It reads PAdES and the older
`adbe.pkcs7.detached`; it does not check a timestamp. It reads a /ByteRange
only the way signing programs write it (from the start of the file, ordered, within the file,
a gap of at most 128 KB of hex, in the same object as the /ByteRange), checks at most 32
signatures and calls a signature invalid if the gap is anything other than a hex string with only zeros after the
DER signature: nothing unsigned can ride along. /Reason and /Location are read from the signed
bytes of the signature dictionary, never from the gap; the signing time comes from the
signed attributes, else from /M. The view shows the result above the pages, with who signed, when and why;
a self-signed certificate is called that, and the chain of trust of other
certificates is not checked. As soon as a signed PDF is changed, the view warns that
saving breaks the signature: the engine rewrites the file. A PDF can be signed several times, one
person after another; every earlier signature stays valid, and Poppler's `pdfsig` agrees
(“Signature is Valid”; “Total document signed” for the last one). An earlier signature does not
cover what came after it, and the view says so: Schreibzeug does not yet check whether the later
revisions only added signatures.

The signing code (node-forge and pdf-lib, about 700 KB before compression) loads when someone
signs or opens a PDF with a signature, not with the app.

## Signatures from others { #signatures-from-others }

The owner of a PDF asks one or more people to sign it, each through a link of their own, without
an account ([issue #81](https://github.com/Speicherstadt/schreibzeug/issues/81)). After each
signature the server [signs the PDF itself](#server-signature). Not yet: a record
of who opened and signed when, and the API for Kontext; they follow in further steps of the issue.

“Annotate → Request signatures …” in the PDF editor, offered on a server to the owner of the file
only (`apps/web/src/editor/use-signature-requests.tsx` and the `signature-*` files beside it), lists the file's requests and starts a new one. Changes not yet saved
are saved first: the request freezes the saved version, and the dialog shows its pages. If the file
was saved from outside meanwhile (another program, the API), the editor shows another version than
the newest: the server then refuses the request (`409`, collab/hub.ts `storedVersion`) and the
dialog says to open the file again. For each
person a name and an address; a click on a page places a field for the person chosen on the left,
with its middle where the click was, about 6 cm wide on A4; a field can be dragged, or moved with
the arrow keys and removed with Delete, and “Add field” places one without a mouse. With two
people or more, “Sign in order, person 1 first” makes each wait for everyone before them; the
arrows beside a person move them up or down, the focus moves along and a screen reader hears where
they went. Schreibzeug tells no one when it is their turn: the owner passes on the links and tells
the next person. The page is the engine's picture of it (`PageCommands.render`), which the engine draws unturned
(pdf/src/file.js `CFile.getPage`; its view turns it, viewer.js `blitPageToCtx`): the dialog turns it
by /Rotate and measures the fields on what is shown, as `shownPages` in `packages/pdf-sign` reads
the page, so a field lands where it was placed. The picture shows the page's content without its
form fields and annotations, which the engine draws apart; a page inserted in the editor since it
was opened has no picture yet (it has no `originIndex`) and shows as a white page of its size.
After “Request signatures” the request is listed with a link per person to copy and pass on
(Schreibzeug sends no email) or to open on this device ([below](#signing-on-this-device)), its state and each person's (in order: numbered, whose turn it is and
who waits), the PDF as signed so far to download, “Cancel request” (it asks first), and once it is
done a link to the signed PDF. With a keyboard the focus stays in the dialog at every step (the
first name when the form opens, “New request” when it closes, “No” when cancelling asks, the person
moved with the arrows), and a live region above list and form says what happened: created,
cancelled, a person moved. A copy button says by itself that the link was copied, or that copying failed and
the link is to be selected by hand.

![The dialog “Request signatures” in the PDF editor: a request with its state and the link for the person to copy](screenshots/signature-request-light.png#only-light){ width="1280" height="800" loading="lazy" }
![The dialog “Request signatures” in the PDF editor: a request with its state and the link for the person to copy](screenshots/signature-request-dark.png#only-dark){ width="1280" height="800" loading="lazy" }

- **The request** (`apps/server/src/signing/`, tables in [Files](files.md#data)) freezes the saved
  version the owner sees and works on its own copy of it: every signature is appended to that copy,
  and the file itself can go on being edited without touching the request. Only the owner of the file creates one (as only the
  owner creates [links](accounts.md#links)), for up to 10 people with up to 20 fields each, valid for
  1, 7 or 30 days. Before it is created, the server tries a signature in every field of the frozen
  PDF and refuses the request if one would not go in (a field off its page, an encrypted PDF, one
  whose certification permits no annotation, a page without area or whose /Rotate is no number; the
  dialog refuses the last two already when it reads the pages), or if the server could not
  [sign it](#server-signature) now.
- **The link** is a random 24-byte token per person, shown to the owner with the request to pass
  on. It opens only that person's part: the PDF as the request holds it, their own fields, their
  name and the requester's; the server says nothing about the other people, though the PDF
  carries the signatures made before, each with its signer's name. It holds while the person has neither
  signed nor declined, the request is open and not past its deadline, and the file is not in the
  trash; otherwise every route answers the same `404`, so a guessed or old link learns nothing.
  Signing and declining must come from a page of this server or a trusted origin (`Origin`,
  `Sec-Fetch-Site` or `Referer`, as for sessions, [Accounts](accounts.md#server)): another site that knows the link
  cannot sign in the person's name. A link may try to sign or decline ten times a minute, a client
  address make 120 requests to links a minute (the address as for the sign-in's rate limit,
  [Accounts](accounts.md#sign-up), an IPv6 address with its /64 network, from which any connection
  can take a new address per request; counted in the server's memory, `apps/server/src/signing/throttle.ts`,
  at most 100,000 keys, after which the older half is forgotten: a forgotten link gets ten more
  tries for 50,000 requests of other keys, which is not worth it); beyond the limits the answer is
  `429` with `Retry-After`.
- **Signing** puts the drawn strokes into every field of the person (below), as an incremental
  update to the request's copy, and the [server's signature](#server-signature) over it; the link
  then no longer holds. If two people sign at the same time,
  the second signature is put onto the first one's result (the copy moves on only from the state it
  was signed on). Declining ends the whole request: no other link holds. In a request in order
  (`ordered`), a person signs only once everyone before them has (otherwise `409`, checked again in
  the transaction that records the signature); their link works from the start, shows how many are
  still before them, without names, and lets them decline at any time
  (`apps/server/test/signing-order.test.ts`).
- **The end:** once everyone has signed, the signed PDF becomes a new file beside the original,
  “<Name> (unterschrieben).pdf” (numbered if the name is taken), in the same transaction as the
  last signature, and the request is completed. The
  owner can cancel an open request; a request past its deadline shows as expired. The level is a
  simple electronic signature ([eIDAS](https://eur-lex.europa.eu/eli/reg/2014/910/oj), Art. 3(10)).
  What it proves is limited by who holds the links: the owner gets every link to pass on and could
  sign with any of them, so the record of who signed when (step 3 in the issue's order) has to say how a
  link was handed on.

The link opens `/sign/<token>` in the web app (`apps/web/src/signing/`), outside the sign-in; the
server sends the page, as every page, with `Referrer-Policy: same-origin`
(`apps/server/src/security-headers.ts`), so the link
reaches no other site as a referrer. The page
says who asks to sign which PDF, under which name and until when, on which pages the person's fields
are (a button per page shows it), and names the level (above) and that it does not replace written
form ([§ 126 BGB](https://www.gesetze-im-internet.de/bgb/__126.html)), which takes a qualified
electronic signature ([§ 126a BGB](https://www.gesetze-im-internet.de/bgb/__126a.html)). Beside it, on a phone below it with most of the screen, the PDF opens
in the engine, read-only and without an editing session, as the request holds it, with the
signatures before. In a request in order, someone whose turn has not come reads to open the link
again when the person who asked says it is their turn; until then “Sign …” stays off. Otherwise it works once the PDF is open and opens the signature dialog of the
editor, here without the last signature of this browser, which may be someone else's, and without
keeping the new one; “Sign and finish” sends the strokes and keeps the dialog with the drawing open
until the server has them, with the reason if it refuses; while they are on their way it cannot be
closed, since the server sets the signature all the same. After 30 seconds without an answer it can,
and says that reloading the page shows whether it was signed; until the answer comes the page sends no
second one, and a refusal that comes late is shown on the page. If the answer is lost, because the connection breaks or a proxy gives up, the failure says so and
that reloading the page shows whether it was signed (or declined), again if another try gets no answer either;
if the server refuses that try, its reason is shown instead. On a phone the pad is narrower but keeps
its proportion, so the signature lands in the PDF as drawn; a page button there scrolls to the PDF.
“Decline …” asks for an optional reason, says
that the request then ends for everyone, and stays open with the reason until the server has it; closed
before that, the page says that it is being sent, after 30 seconds without an answer that reloading shows
whether it was declined, and then what the dialog would have said if it fails or the answer is lost.
Afterwards the page says what happened, with the focus on its heading, and nothing else: the link
no longer holds, and opening it again says so, as does every link that does not hold, with whom to
ask for a new one. Without a network both dialogs say at once that the server cannot be reached, and nothing is sent
later on its own; the same goes for the owner's dialog (requesting, cancelling, downloading).
If requesting or cancelling fails, it loads its list again, since the server may have done it all the same: after
a request without an answer the form says to look in the list before trying again, and a request the list shows as
cancelled counts as cancelled.

![The page behind a link to sign: who asks, the pages with the person's fields, sign or decline, and the PDF beside it](screenshots/signing-light.png#only-light){ width="1280" height="800" loading="lazy" }
![The page behind a link to sign: who asks, the pages with the person's fields, sign or decline, and the PDF beside it](screenshots/signing-dark.png#only-dark){ width="1280" height="800" loading="lazy" }

The drawn signature goes in with `packages/pdf-sign` `addInkSignature`, as an incremental update,
so the bytes before stay as they are and every earlier digital signature stays valid.

- A field is given as a share of the page as a reader shows it: measured from the top left of the
  crop box cut down to the media box (14.11.2; corners in either order, 7.9.5; the media box if
  they do not meet, as Poppler and pdf.js do; a crop box that is not four numbers counts as absent,
  as they read it), turned clockwise by the page's /Rotate (Table 30). The function turns it into
  the page's own coordinates, so a signature drawn left to right lies left to right on screen, on a
  turned page too.
- Each field gets an ink annotation (12.5.6.13): the strokes fitted into the field with their
  proportions and centred in it, half the pen's width away from its edges (the appearance is clipped
  to the field, Table 95), in the dialog's blue and 1.2 pt wide, with an appearance stream
  (12.5.5) that draws the same paths, so every reader shows the same; flagged Print and Locked
  (Table 165), the name of the person in /T. It is a signature to look at, not a digital signature.
  The page gets an /Annots array of its own with the new annotation: an indirect array may be
  shared with another page (7.3.10), which would then show the signature as well.
- It refuses a field outside its page or on a page the PDF does not have, more than 200 fields,
  a drawing without points, with more than 20,000 points or a point further than 1,000,000 from
  the origin (beyond that, fitting it in would write NaN), a page without a readable media box,
  a PDF certified with DocMDP P 1 or 2, which permit no new annotation (Table 254), and what
  [signing](#digital-signatures) refuses (step 2), the check of the finished file included.

### The server's signature { #server-signature }

After each person's signature the server signs the PDF with a certificate of its own, as a further
incremental update (`apps/server/src/signing/server-signature.ts`); the signatures before stay
valid. Whoever changes signed bytes later makes the signature invalid. Something appended later, as
a further incremental update, leaves it valid, but readers show that it no longer covers the whole
file (`pdfsig`: “Not total document signed”; Schreibzeug: “The PDF was extended after signing”).
The reason names whose signature it follows (“Nach der Unterschrift von Anna Berger”). It does not
prove who the person was, and the certificate is the server's, not theirs.

- **The certificate** is the PKCS#12 file the operator sets up, otherwise a self-signed one the
  server makes on its first start and keeps in its data folder
  ([Installation](installation.md#signing-certificate)). Readers show a self-signed one as an
  unknown identity: the signature still reveals a change, but no one vouches for the name
  “Schreibzeug”.
- **A timestamp** (RFC 3161) goes in only with `SCHREIBZEUG_TSA_URL`. Without it, the time in the
  signature is the server's own clock. The server checks what the service must have stamped, the
  nonce, the service's signature (RSA with PKCS#1 v1.5, or ECDSA) and its certificate against the one it
  names (2.2; compared only if it is named by its SHA-256); whether that can be trusted is up to whoever reads the PDF. If
  several people sign at the same moment, a signature set again on the other's result asks for a
  further stamp.
- **If the server cannot sign**, because its certificate has expired or the timestamp service does
  not answer within 10 seconds or not as it must, nothing is recorded: the person reads what to do, the
  dialog keeps the drawing, and the link still holds for another try. A PDF without the signature,
  or without the timestamp the operator asked for, never leaves as signed. A new request is
  refused too while the certificate is not valid; the timestamp service is not asked then, because
  some charge for each stamp. The reason is in the server's log, without the service's address.
- **Requests that were open before the server signed** go on: the next signature covers everything
  in the PDF so far. PDFs completed before stay as they are.

### Signing on this device { #signing-on-this-device }

Someone who signs on the spot, say a customer signing a delivery note on the owner's tablet, needs
no link passed on to them ([issue #106](https://github.com/Speicherstadt/schreibzeug/issues/106)).
In the list of a request, “Have them sign here” beside each person who can still sign (in a
request in order, only the person whose turn it is) opens that person's link in a new tab
(`SignHere` in `signature-request-list.tsx`); its accessible name adds the person and that a new
tab opens, an icon shows the latter. It is the page described above: the PDF to read and sign,
nothing of the editor, on a phone or a tablet as well. The owner hands over the device, the person
signs, and the owner closes the tab. Back in the editor's tab, the list loads again, the live region
says who has signed or declined, and the focus that lay on the vanished link goes to the state of
the request. The browser stays signed in, and the editor's tab stays open behind the new one:
someone who switches tabs or types an address reaches whatever the owner can. The dialog says so
above the list as long as someone can sign here: hand over the device only for signing, and close
the new tab once the page says “Signed”. On a phone the link is 44 px high; from a tablet's width
on, link, copy button and “Have them sign here” stay together at the right end of the person's row.
Everything else works as for any request.

What the result shows and what it does not:

- The PDF holds the date and time of the signature in /M of the ink annotation (ISO 32000-1,
  12.5.2), not as text on the page.
- The server keeps the SHA-256 of the frozen PDF and of the signed one, and when each person
  signed. No view shows the checksums yet; the API gives the SHA-256 of each version of a file
  (`GET /files/:id/versions`), the signed file's among them. A reader learns nothing of them.
- A reader recognizes a later change by the [server's signature](#server-signature): changed bytes
  make it invalid, and something appended is shown as not covered.
- The name of the person is the one the owner typed in. Signed on the owner's device, nothing tells
  the owner's hand from the person's: the PDF shows a drawing, not an identity. The level is the
  simple electronic signature named above, not a qualified one.

## Pages between files { #pages-between-files }

“Pages → Append PDF…” adds the pages of a PDF from your computer at the end, the way pages pasted
into the thumbnails come in (`CPDFDoc.MergePagesBinary` in one step of the
history); forms and annotations of both files remain. “Save as new PDF” turns
the selected pages, with whatever was changed on them, into a PDF
(`CPDFDoc.GetPagesBinary`, which `drawingfile.wasm` `SplitPages` writes) and saves it next to
the file as “<Name> – Pages 1–2.pdf” (in “My files” if the folder belongs to
someone else).

## E-invoices (ZUGFeRD) { #e-invoices-zugferd }

A ZUGFeRD or Factur-X invoice is a PDF for humans with the invoice for machines attached as
XML (CII; an XRechnung or a UBL invoice can be attached the same
way). When you open such a PDF, you see a card above it: number and date of the invoice, who sends it
to whom, net, tax and total, what is due by when; “Details” adds IBAN,
payment reference, VAT ID, service period and the line items. “Download XML” delivers the
attached XML as it is, for accounting software that wants it on its own. The card shows
what the XML says, not what the page shows: a change to the PDF does not change the invoice data,
and the card says so.

`packages/einvoice` delegates PDF attachment extraction and CII/UBL XML reading to
`@speicherstadt/einvoice` (zero Node built-ins, errors as values):

- `extractEmbeddedXml` searches the `EmbeddedFiles` name tree, `/AF` of the catalog (PDF/A-3) and,
  if both turn up nothing, every file specification, and prefers `factur-x.xml`,
  `zugferd-invoice.xml` and `xrechnung.xml` over other XML attachments. An attachment is unpacked to at most
  32 MB.
- `readInvoiceXml` reads CII (ZUGFeRD 1 and 2, Factur-X, XRechnung CII) and UBL (Invoice,
  CreditNote) with fast-xml-parser, without namespace prefixes; amounts in cents as integers,
  credit notes negative. XML it cannot read yields the reason, and the card shows it
  next to the download.

On save the attachment stays: x2t writes the changes into the PDF itself (see “Opening and
saving”), and `e2e/pdf-invoice.spec.ts` reads the invoice back from the saved file after rotating
a page. How ZUGFeRD invoices are created from a text document is described under
[E-invoices](e-invoice.md).

## Text recognition { #text-recognition }

A scanned PDF consists of images of pages: its words can be neither searched nor
copied. When you open one, you see a notice above it (“This PDF consists only of images…”),
and “Recognize text” there or under “Pages → Recognize text (OCR)…” recognizes the text with
[Tesseract](https://github.com/naptha/tesseract.js) (Apache-2.0) in a worker of the page, German
and English, and saves the PDF as a new version. It looks as before; the text lies
invisibly over the page, where its letters are.

- Which pages: `packages/pdf-ocr` `textlessPages` reads the saved PDF with pdf-lib and takes
  the pages whose content, including the form XObjects it draws, shows no text (no
  `Tj`/`TJ` in a text object). Pages with text stay as they are, so a second pass
  finds nothing to do.
- The page images: the engine renders each of these pages at 300 dpi, unrotated and without
  annotations (`PageCommands.render` → pdf/src/file.js `CFile.getPage`); Tesseract gets them as
  PNG, because its loader does not recognize the frame's canvas elements as canvas.
- The text layer: `addTextLayer` sets each word in Helvetica, text rendering mode 3
  (invisible, ISO 32000-1 9.3.6), at the position and height of its box in the image and
  stretched to its width (`Tz`), the way OCRmyPDF does it; Helvetica is not embedded, since invisible text
  is never drawn. Characters WinAnsi has no code for become “?”.
- Nothing leaves your computer: tesseract.js would load its core and the language models from a CDN;
  `apps/web/ocr-plugin.ts` serves them from the app under `/ocr` instead (the core
  built with and without SIMD, `tessdata_best` integer models of `deu` and `eng`, together about
  16 MB), and the desktop app has them offline. They load when text is recognized, not with the app.

A digitally signed PDF is not changed: the text layer would break the signature.

## PDF/A { #pdfa }

“File → Download as PDF/A” delivers the PDF with the changes made as PDF/A-2 for
archiving, as “<Name> (PDF-A).pdf”; the saved file stays as it is. x2t
redraws the PDF into a PDF/A (`X2tConverter/src/lib/pdf_image.h`: with `m_bIsPDFA`, a PDF
is not copied into a PDF), with the changes file applied first, as on save, and
the fonts the engine drew it with in `m_sFontDir` (`print.ts`).
Text documents, spreadsheets and presentations have the same menu item (`docs/engine.md`).

The PDF/A embeds every font, as it must. One limit: a PDF that leaves out one of the 14
standard fonts (Helvetica, Times, Courier and their styles, which a reader
brings along) is drawn with the converter's own copies, and those are Type 1 fonts;
x2t, however, only embeds TrueType, OpenType and CFF fonts (`PdfFile/PdfWriter.cpp`
`GetFont`), so the text in these fonts becomes outlines: it looks the same but
cannot be searched or copied. Text in fonts the PDF embeds stays text.

## Pens { #pens }

Pens are `asc_CStroke` objects, the way web-apps builds them (`Toolbar.js`
`onInsertShapeComment`): a solid color, a width in millimeters, opaque. Only one
tool is on at a time; switching ends the previous one the way it was started. The last page cannot
be removed; the toolbar says so.

## Typing into forms { #typing-into-forms }

The editor looks up a font for every new character and loads it while you type. Until it is there, the engine
drops every further key (`common/text_input2.js` `checkTextInput`, `onKeyDown`), so with fast typing the second
key got lost. When a PDF opens, `preloadTypingFonts` has the font selection collect the fonts for the characters
of German and English texts and loads them, as the first key would; any other character that needs a font still
costs the keys after it. For a line break and to measure a space, the engine looked for Korean fonts as well, and
the form field could drop the one key at which it noticed (`pdf/src/document.js` `getTextController` →
`checkFieldFont`). `skipFontsForControlCharacters` and [`skipFontsForMeasuring`](engine.md#opening-fast-on-a-phone-too)
have it look for none.
Tab jumps to the next field; `editFieldAfterTab` (`src/pdf-fields.ts`) lets Delete, Backspace, Home and End work
there if you can type in the field, which the engine only allows after a click.

A form's JavaScript (format, keystroke, calculation and link actions) does not
run, so a field formatted by script shows its raw value; the saved PDF keeps the scripts
([Code in documents](engine.md#code-in-documents-does-not-run)).

## Links { #links }

A click on a link, or on a button with an address, opens http, https and mailto addresses in a new tab;
other addresses open nothing. In a [text document](engine.md#links) it takes Ctrl+click. On the page behind
a link to sign, links in the PDF open nothing.

- **The answer is always “don't open”:** the engine asks with `asc_onOpenLinkPdfForm`, and until it gets an
  answer it sends nothing to the others and never reports the PDF as saved. It would open any address
  itself, so the app does it (`src/pdf-actions.ts` `pdfLinkOpens`).
- **Only after a click:** a PDF can also ask when the mouse passes over a button, and the engine asks on a
  right click on a button as well.
- **An action that fails** would count as a [failed engine](engine.md#when-the-engine-fails), so
  `finishFailedActions` ends it and the next one runs. `resetKnownFields` leaves out fields that “reset”
  names but the PDF doesn't have.

## Copying and pasting { #copying }

`packages/editor-core/src/pdf-copy.ts` wraps the engine's functions for copying and cutting (`pdf/api.js`
`asc_CheckCopy`, `asc_SelectionCut`):

- **In a form field** it asks for the plain text only. For its HTML and internal copy the engine would draw the
  field and stop with an error, and nothing would reach the clipboard. The text gets ordinary line breaks.
- **A password field** gives nothing, as in a browser, and cutting leaves its text alone.
- **Marks on the text** (highlight, underline, strikeout, an area to black out that is not applied yet) are not
  copied or cut, nor is anything selected together with one; the engine stops with an error there.
- **After any other error** the engine's history is restored. The engine copies with it off, and an error left it
  off: what was written next was neither saved nor sent to the others.

A form field and a text box take text only, but the engine pastes it as paragraphs: it joins lines without
anything between them (`pdf/src/document.js` `InsertContent`) and mostly loses HTML with several paragraphs.
`packages/editor-core/src/pdf-paste.ts` therefore wraps `asc_PasteData` and enters the plain text like typed text:

- **In a multi-line field** line breaks stay, unless the lines do not fit into a field without scrolling: then
  each becomes a space.
- **In a single-line field and a text box** the engine turns each into a space.
- **While fonts load** the engine takes no keys, so Tab cannot send the text into the next field.

The engine enters typed or pasted text only once its font is there (`common/text_input2.js` `checkTextInput`,
`word/api.js` `pre_Paste`). Saving leaves the field, and text that came later found none and was lost, while the
status said "Gespeichert". So saving, downloading and printing first wait for the font while a field or text box is
open (`textArrived` in `src/pdf-typing.ts`). If it does not come within 30 seconds, they fail with a message instead:
the field stays open and still gets its text. A font that fails to load is given up after three attempts, and the text
is entered without it. Whoever leaves the document meanwhile waits five more seconds; then the rest is saved without the
text. A paste the engine puts off until the page is drawn counts as well (`postponedPastes`). While text waits,
the status says that it is not saved, and closing the tab asks first (`followArrivingText`); whoever leaves waits
no longer than those five seconds.

Whoever leaves the field during the wait, for example with a click into the next one, still gets pasted text into the
field they pasted it into: it is entered right before the engine leaves the field (`src/pdf-paste.ts`) and drawn once the
font is there. The engine alone would enter it into whatever field is open by then.

`src/pdf-field-text.ts` corrects three more things about the text of form fields:

- **A field with a character limit** (`MaxLen`) keeps the beginning of a longer text, as when typing. The engine cuts
  off the front (`pdf/src/forms/text.js` `clipEnterChars`). Line breaks count, as they do when the field is left.
- **Characters beyond U+FFFF**, such as emoji and rare Chinese characters, stay what they are. The engine puts text
  together with `String.fromCharCode` when it reads it (`word/Editor/Run.js` `Get_Text`) and when a field is left
  (`UpdateDisplayValue`), which turned U+1F600 into U+F600. It also counts the selection in UTF-16 but
  places it by characters (`CalcDocPos`), so the editor failed on the next key or composed letter behind an emoji.
- **A multi-line field without scrolling** always has room for one line, even if its font is higher than the field. The
  engine only compares the heights (`IsTextOutOfForm`) and took back every letter. A second line that does not fit is
  still refused. An automatic font size (0 in the file) gets smaller first, down to about 1 pt.

## Together { #together }

Several people edit a PDF at the same time, like an Office file: the PDF view opens
in the file's editing session ([Collaboration](collaboration.md)), the PDF editor sends
its changes through the relay and plays in those of the others (pdf/src/CollaborativeEditing.js),
and every save writes everyone's changes into the PDF the session started with. Notes,
markups, form values and page operations of one person appear for the others.

Filling in a form does not wait for the relay (`src/pdf-form-together.ts`). The PDF editor would fetch the
field's lock for every key in a field that was clicked, when a field is left and for every click on a box, and
drop keys and clicks until the answer (`pdf/src/document.js` `Document_Is_SelectionLocked`, `private_CheckActionLock`). It
does not use the exception the engine has for fast mode (`word/Editor/CollaborativeEditing.js` `OnEnd_CheckLock`),
so `editor-core` passes it on, also for a text box on the page that is open or being opened. Nothing typed is shared before the field is left. What is entered in a field someone
else holds, for example because they are removing its page, is still refused, at the latest when the field is
left.

When two people fill in the same field at the same moment, everyone ends up with the value that reached the
relay last. The engine alone would often show each of them the other's value for good: before it sends, it applies
what others have sent, and it protects the own value that is not sent yet only while no other field is open,
and never among options. Only one person sends at a time
([Collaboration](collaboration.md#one-saves-at-a-time)), so the own value comes after all of that in the relay's log, and
`editor-core` sets it again, unless it has been undone before it was sent. In a field that person is typing into
again, that is only the value Escape brings back; what they have typed stays (`src/pdf-typed.ts`, below).

- Leaving a text field unchanged sends nothing, as the engine does for a combo box. Otherwise everyone would see
  the old text while the file has the new value.
- Of a group of options only the last one chosen stays checked. If someone clears the group last, none is.
- If the options' values are numbers, such as a rating from 1 to 3, the engine would take the value for a position
  in the list, and the others would mostly see no option checked; `editor-core` compares the values first.

What someone undid is forgotten before the changes of the others are played in (`forgetUndoneSteps` in
`packages/editor-core/src/pdf-history.ts`). The engine would take the undone steps for unsent ones of its own and
leave out changes of the same kind (`common/CollaborativeEditingBase.js` `private_CollectOwnChanges`,
`private_AddOverallChange`): a PDF someone else appended arrived without its content, and the next save dropped its
pages. Redo loses nothing by it: right after playing the changes in, the engine clears its history anyway
(`Send_Changes`).

The same would happen to unsent steps when two people append a PDF at the same moment, so they take turns
(`packages/editor-core/src/pdf-append.ts`). The engine has a lock for it (`locks.merge` in pdf/src/document.js), but asks for it
only when pages are pasted, and only afterwards: if the relay refuses, it takes the pages back without a word. Schreibzeug
asks first, and while someone else holds the lock or their pages are not played in yet, it asks again every 40 ms. On a fast
connection that takes well under a second; after two seconds a notice says that the PDF still waits. If the relay does not
answer within ten seconds, the engine would refuse the lock itself from then on (`common/docscoapi.js` `askLock`), so
Schreibzeug clears that question before it asks again (`askForMergeLock`). The engine gives the lock
back with its next save, the relay when the connection of its holder breaks. Without a connection the PDF waits until it is
back; if the engine is not let back in ([Losing the connection](collaboration.md#losing-the-connection)), a notice
says that it was not appended. If the connection breaks between the answer and the save, both can still hold unsent pages, and
then a save again has only the pages of whoever saves.

Undoing an appended PDF while others edit takes out its pages, and the PDF behind them only if it is the last one
appended (`packages/editor-core/src/pdf-undo-append.ts`). The engine always takes out the last one, whoever appended it
(pdf/src/history/documentChanges.js, `Undo` of `CChangesPDFDocumentEndMergePages`): the other person's page stayed on
the screen, but was missing in the saved file. So undo asks for the same lock first. If it is refused, if someone appended a PDF
later, if the engine gave two files the same name (`private_GetNextMergeName`), or if someone else deleted one of the pages, only the pages go. Their content then stays in the saved
file, unseen, as after deleting a page.

Pages can also be removed, added, moved, turned and appended while a form field or text box is open
(`leaveFieldBefore` in `packages/editor-core/src/pdf-history.ts`). The engine puts the step into the history of the
open field, which nobody else gets (`pdf/src/document.js` `StartAction`): the others and the file kept the old
pages. Now the field is left first, and what was typed is a step of its own. With other people in the PDF, steps
sent together are undone together, so undo right after it takes back both. The same goes for putting in a signature
and for applying redactions. Whoever types on a page someone else moves keeps the text, but the engine
leaves the field once the page is out of view.

A page keeps its locks when the step that added it is undone while others edit (`keepPageLocks` in
`packages/editor-core/src/pdf-page-locks.ts`). The engine sets them to null then (pdf/src/history/documentChanges.js
`CChangesPDFDocumentPageLocks`), and if someone else had removed the page and brought it back, or moved it, drawing
it failed for everyone (pdf/src/viewer.js `IsDeleteLock`). If someone moved the added page or brought it back
before, undoing does not take it out: it stays for everyone, without the notes and form fields that came with it.

Whoever is still typing into a field keeps their text when someone else fills it in (`src/pdf-typed.ts`). The
engine alone would replace the whole text, while the cursor and the field's history still belong to the old one:
the text was damaged, or the editor failed. When the person leaves the field, what they typed counts for everyone;
nothing tells them that it replaces the other value. Escape, undoing everything typed and undoing after leaving the
field show the other value instead.
In a field that is open but holds nothing typed, the other value shows up at once, but only after the engine has
put the cursor back: a cursor behind the end of a shorter value would make the editor fail too. The same goes for an
option someone else chooses. If the combo box takes a choice over at once, the engine would also close the field
being typed into here, even another one, and the others would never get what was typed; `editor-core` keeps it open.
It does the same when someone removes a page. If the field is on that page, what was typed is taken over as when
the field is left: when the page comes back, everyone and the file have it. Right after the removal is played in,
`editor-core` first releases the locks that came free with it, or the engine would take the value back, and it
sets the text on removed pages too, on each that has the field, which the engine skips (`pdf/src/document.js`
`GetAllWidgets`).
When someone appends a PDF, the engine sets every empty field to its value again, for the others too; that does not
replace what is being typed either.
A word the input method has not confirmed yet counts as typed. When everything in the field is selected, it stays
so, and the next key replaces the other value too. A list box holds nothing typed and shows the other choice at once.
The same goes for a text box on the page (`src/pdf-typed-text-box.ts`): what is being typed stays when someone else
changes or deletes it, and counts when the text box is left. If it is gone by then, the text is back in it as soon as
someone undoes the deletion.

A text box has its text in the file three times: formatted (`RC`), drawn (`AP`) and plain (`Contents`). Schreibzeug
shows the first two; other programs read `Contents`, for example for a list of comments. When the engine plays in,
undoes or redoes a change of `Contents`, it puts the text of a text box or a line with a caption on the change instead
of the annotation (`pdf/src/history/annotsChanges.js` `CChangesPDFAnnotContents`): a save by someone else dropped it,
and after an undo it was still there. `src/pdf-text-box.ts` sets it on the annotation. It also separates the paragraphs
with a carriage return (ISO 32000-1, 12.5.6.2), where the engine joins them without anything
(`pdf/src/annotations/freeText.js` `Blur`).

## Tests { #tests }

`e2e/pdf-sign.spec.ts` signs through the app with a certificate created for the test (first
with a wrong password), then with a second one, checks the saved file, the warning after a change
and that the changed PDF is not signed again;
`packages/pdf-sign/test` signs and checks below the app, including a changed byte, bytes appended after
signing, data hidden in the padding of /Contents, a range reaching past
the end of the file and thousands of nonsensical /ByteRange entries, and signs twice, into a file
with a cross-reference table and one with a cross-reference stream, checked with `checkSignatures`
and Poppler's `pdfsig` ([Checks](development.md#checks)), and refuses a certified
PDF with DocMDP P 1, an encrypted one and one whose startxref leads nowhere;
`test/pades.test.ts` and `test/timestamp.test.ts` check the format against OpenSSL, which verifies
it as CAdES and plays the timestamp service, and swap the certificate for another one with the same key;
`e2e/pdf-copy.spec.ts` copies and cuts in form fields, copies from a text box and the page list, presses Ctrl+C
and Ctrl+X on marks, and checks what is saved after it; `e2e/pdf-copy-browsers.spec.ts` does the main cases in
Firefox and WebKit too; `e2e/pdf-paste-lines.spec.ts` pastes several lines into fields and text boxes;
`e2e/pdf-undone-append.spec.ts` has one person append a PDF and undo it, another append one, and checks the pages in
the saved file and after opening it again; `e2e/pdf-append-together.spec.ts` has two people append at once, and one
append without a connection; `e2e/pdf-append-undo.spec.ts` undoes one of several appended PDFs;
`e2e/pdf-page-undo.spec.ts` undoes an added page that someone else removed or moved;
`e2e/sign-request.spec.ts` goes through the dialog: two people, a field placed by a click and one
by the keyboard, the links, both signing, the signed PDF as a new file; a turned and cropped page
shown as a reader shows it; cancelling; axe on the dialog, light and dark; and no entry for someone
the PDF is only shared with. `e2e/sign-failure.spec.ts` has the server refuse: when requesting
signatures, the reason and the button in view on a phone, a tablet and a desktop, the focus kept, and what
the dialog says when saving or reading the PDF fails before a new request; when
signing, both in view at 200 % zoom, no way to close the dialog while the signature is on its way, and
what happens without a network, when signing and when declining. `e2e/sign-sending.spec.ts` looks at the time in between: a double
click sends once, the footer covers nothing the keyboard reaches, a request made or cancelled without a network, a lost answer, and no answer at all.
`e2e/sign-lost-answer.spec.ts` closes a dialog before the answer comes, looks at the owner's list and messages after a lost one, and has a
cancellation fail while a new form is open. `e2e/sign-here.spec.ts` signs on this device: the page of the link
in a new tab, without the editor's menus, the signed PDF as a new file with the time of signing in
/M, the warning above the list, in a request in order the link only for the person whose turn it
is, the list up to date as soon as the editor's tab is shown again, with what happened in the live
region and the focus on the request's state, the focus left where it is when someone signs
elsewhere and nothing of the owner's vanished, and the link at the right end of the row at 768, 1024
and 1280 px and 44 px high on a phone. `e2e/sign-link.spec.ts` opens a link in a browser without a session, signs with a drawn signature
(not offered the one kept in the browser, nor keeping its own) and checks the PDF of the request
and the focus and tab title afterwards, keeps the drawing when sending fails, declines, opens a
link that does not hold, runs axe on the page and the decline dialog, light and dark, and checks on
a small phone the room for the PDF, the page buttons and a pad in proportion;
`apps/web/src/editor/signature-pad.test.ts` the points of a pad shown smaller;
`apps/web/src/editor/signature-fields.test.ts` where a field lands and how it moves; `apps/server/test/signing.test.ts` goes through
requests and links: who may create, read and
cancel one (nobody but the owner, no token that may only read the links), what a link shows and
what it does not, the signature only in that person's fields, the link that holds no longer after
signing, declining, the deadline, cancelling and the trash, the frozen copy, two people signing at
once, requests from another site, drawings that are empty or too large, the new file at the end,
the blobs kept from collection, and how often a link and an address may ask
(`test/throttle.test.ts` the window itself); `test/signing-races.test.ts` what may happen while a
signature is being put into the PDF (the file goes into the trash, the request is cancelled or
declined, the same link signs twice, the last two people sign at once) and migration 0006 over a
database that already holds files; `test/server-signature.test.ts` the server's signature after each
person's, a changed byte, something appended, a request from before it, an expired certificate and a timestamp service
that fails in every way; `test/signing-identity.test.ts` where the certificate comes from, its
file mode, the backup and a start with a wrong password;
`packages/pdf-sign/test/ink.test.ts` puts a drawn signature into fields (positions worked out by
hand, on pages turned by 0°, 90°, 180° and 270°, with a crop box, one beyond the media box and one
with its corners the other way round), checks that an earlier signature stays valid, that
Poppler's `pdftoppm` draws it where the field is, and what it refuses; `test/ink-angriff.test.ts`
has the attacks from the security review: an /Annots array shared with a page without a field (for
the signature field of signing too), points large enough to make NaN, too many points and fields,
and a crop box or media box that is not four numbers;
`test/angriff.test.ts`, `test/umgehung.test.ts` and `test/einstieg.test.ts` hide a second copy of
a page or of /Annots behind %%EOF, in an update its cross-references do not name, behind a stream
or a cross-reference stream, beyond /Size, or behind the first “endobj” of a file that reads as
linearized (also written as `+7 0 obj`, `/Lineari#7aed` or `8 0obj`, or hidden in a string), and
check that it is not signed (`test/linearisiert-stream.test.ts` too; `test/linearisiert-danach.test.ts`
also that no drawn signature goes into fields there); every PDF in `test-files`, a
linearized PDF built after F.3 and one with an update after it still sign.
`e2e/pdf-invoice.spec.ts` opens `test-files/rechnung.pdf` (a ZUGFeRD invoice, written by
`test-files/rechnung.ts`), checks the card and the XML download and that the
invoice is kept on save; `packages/einvoice/test` reads CII, ZUGFeRD 2 BASIC WL, UBL and a
UBL credit note and finds the XML among other attachments. `e2e/pdf-ocr.spec.ts` uploads a scan
created in the browser (text drawn into a PNG), recognizes its text through the notice and
checks the saved text layer and that a second pass has nothing to do;
`packages/pdf-ocr/test` checks which pages count as textless and where the words go, and
`apps/web/src/editor/ocr.test.ts` the pass over the pages. `e2e/pdf-a.spec.ts` downloads a
text document and an edited PDF as PDF/A and checks the conformance in the
XMP metadata, the output intent and that every font is embedded with a ToUnicode table.
`e2e/pdf-narrow.spec.ts` opens the comments in a narrowing window and on a phone, also held sideways, and zooms out afterwards.
`e2e/pdf-engine.spec.ts` checks the engine below the app; in `e2e/pdf-together.spec.ts`
two people fill in and comment on the same PDF, in `e2e/pdf-comments.spec.ts` with a field still
open. `e2e/pdf-same-field.spec.ts` has one person type into a text field, a combo box and a field with several lines
while the other one fills it in, takes the typing back with undo and Escape, and has a shorter value arrive in a
field that is only open; the other person also chooses options from the list.
It also turns and adds pages after leaving the field with Enter or Escape, has a list box open, and goes on
typing while the other person removes a page and brings it back or appends a PDF.
`e2e/pdf-pages-open-field.spec.ts` removes, adds, turns, moves and appends pages while a field is open, has someone
type on a page the other person removes and brings back, also a word that is not confirmed yet, and moves it; both
people and the file have the same afterwards. `e2e/pdf-marks-open-field.spec.ts` signs and redacts with a field open.
`e2e/pdf-form-together.spec.ts` delays the relay while two people fill in a form: every
key and click counts, also taps on a phone, a pasted value whose field is left right away and what is typed
while the other one clicks; after filling in the same field at once or clearing an option both and the file have
the same value, and both see the same after undo, Escape or leaving a field unchanged.
Without a delay, a rating arrives as it was chosen. `e2e/pdf-lost-lock.spec.ts` cuts the connection while
someone types on in a field that is already saved: the field keeps its text. `e2e/pdf-text-box-together.spec.ts`
delays the relay while someone types into a text box: every key counts, also a word of an input method, and the text
stays when the other person changes, moves or deletes the text box. `e2e/pdf-answers.spec.ts` answers, resolves and reopens a note and a comment on a text box, also with
two people in the PDF and on a rectangle; it checks the order, text, state and place in the saved file.
`e2e/pdf-phone.spec.ts` writes into form fields and text
boxes with a finger, on an emulated phone and tablet, also a word the keyboard has not confirmed yet; it shows
where the keys go, not whether an on-screen keyboard opens. `e2e/pdf-clicks.spec.ts` clicks while the
engine draws, waits for the relay or has no connection.
`e2e/pdf-unconfirmed-word.spec.ts` saves while a word of an input method is still unconfirmed, alone and
with two people, and with two people also a confirmed one. `e2e/pdf-composed-word.spec.ts` replaces a
value with such a word, exceeds the length of a field, cancels the word, and writes one
after the undo of a note.
`e2e/pdf-save-fonts.spec.ts` saves while the font of typed or pasted text still loads, in a form field and a
text box, alone and with two people, with a font that does not load, and when someone leaves while it hangs.
`e2e/pdf-paste-leave.spec.ts` leaves the field instead, for another one, a text box or the page.
`e2e/pdf-field-text.spec.ts` pastes text that is too long, line breaks and emoji.
`e2e/pdf-field-room.spec.ts` fills in fields without scrolling whose font is too high or automatic.
`e2e/pdf-text-box-contents.spec.ts` reads the plain text of a text box from the file after another person's
save, with two lines, and after undo and redo.
`e2e/pdf-lines.spec.ts` types across the first line break in a field and the
first space in one that does not scroll, while fonts load slowly, `e2e/pdf-search.spec.ts` finds text with
Ctrl+F and goes from match to match.
`e2e/pdf-tab.spec.ts` fills in a form with the keyboard after the first click: deleting and undoing in
fields reached with Tab and Shift+Tab, deleting where there is nothing to delete, and typing while someone
else has the form open over a slow network.
`e2e/pdf-note-page.spec.ts` checks which page a note is saved on, on an emulated phone and in
windows of two widths, also for a note from the context menu and after a click
on a link. `e2e/pdf-long-press.spec.ts` holds a finger on a text
field, a combo box and a note on a phone, and on a text field on a tablet, and moves it a little: the
PDF stays editable, and on the tablet the next field is filled in and saved.
`e2e/pdf-links.spec.ts` clicks links and buttons with an address, a script or a reset, while editing, in
an older version and on a phone, and checks what opens and that changes are still saved and reach the others.
`e2e/pdf.spec.ts` works its way through the app with
`test-files/formular.pdf`: rotate a page and insert one, fill in both fields
(typed right away, with Tab to the next), remove a page and not the last one, add a
note and a drawing, highlight, redact a heading, sign with a
drawn signature, append `test-files/anhang.pdf`, save a page as a PDF of its
own. Every test reads the saved file back with pdf-lib: pages, rotation,
field values, annotations and the text left on the page.
`packages/editor-core/test/pdf.test.ts` checks the calls the commands make.
