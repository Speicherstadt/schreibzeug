<a id="pdf-signatures"></a>

# PDF signatures, inside

For developers. For using it, see [Signing a PDF](pdf-editor.md#signing).

## Digital signatures

“Annotate → Sign digitally…” signs the PDF with the person's own certificate, a
PKCS#12 file (.p12, .pfx) and its password, in the browser; the certificate never leaves it
(PKCS#12, RSA; not a qualified eIDAS signature).
`packages/pdf-sign` does the work, without the engine:

1. `readIdentity` opens the PKCS#12 file with node-forge (RSA keys; a wrong password
   is reported as such) and takes the certificate that belongs to the key, the others unchanged as
   its chain, whatever keys their authorities use.
2. `signPdf` appends an invisible signature field (in an /Annots array of the first page's own, for the same reason as
   [below](#signatures-from-others)) and a signature dictionary
   (`/Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached`, a /Contents of 16 KB of zeros, a /ByteRange of
   placeholders) to the file as an incremental update (ISO 32000-1 7.5.6, `src/update.ts`): the new and changed
   objects, a cross-reference section for just them in the kind of the section startxref points to (a table or a
   cross-reference stream, 7.5.8.1) and a trailer with the entries of the previous one, a new /Size, /Prev and a new
   second half of /ID (14.4); /XRefStm and the entries only a cross-reference stream has are not carried over.

   New objects are numbered from the previous /Size on, never above it; an update that would go past 8,388,607
   indirect objects (Annex C, Table C.1) is refused. The bytes before stay as they are.

   It then fills in the byte range around /Contents and a detached CMS signature over those bytes (12.8;
   `src/cms.ts`).

   It is a PAdES signature of level B-B
   ([ETSI EN 319 142-1](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.02.01_60/en_31914201v010201p.pdf),
   6.3): SHA-256 with RSA, content type, message digest and the hash of the certificate (signing-certificate-v2, RFC
   5035) as signed attributes, the claimed time in /M and not in the signature.

   With a timestamp (`src/timestamp.ts`), as [the server](#the-servers-signature) can add one, it is level B-T.

    It refuses:

    - an encrypted PDF;
    - one certified so that no change is permitted (DocMDP with P 1, 12.8.2.2); P 2 and 3 permit
      signing;
    - one whose cross-reference streams name over 10,000 more entries (/Index, else /Size; Table 17) than their data
      holds, or over 2,000,000 in all (`src/load.ts`). A /Size that is a little too large is fine. pdf-lib gets these
      streams without their entries: it would make an object for each and use none;
    - one in which an object its cross-references point to is not, byte for byte, the one pdf-lib read, streams
      included, or lies at or beyond /Size (`src/xref.ts`). pdf-lib takes the last copy in the file, readers follow
      the cross-references; otherwise the update could rewrite and sign something no reader showed before.

      What pdf-lib read beyond that, no reader reaches, so it is dropped. Where it reads the structure of a table
      (subsection headers, the trailer), it skips comments as a reader does (7.2.3);
    - for the same reason, one a reader could enter elsewhere than through the last startxref: a header not at byte 0
      (7.5.2), anything but white space after the last %%EOF (7.5.5), and a file a reader could read as linearized
      from somewhere else than startxref.

      Poppler does that when the first object has /Linearized and its /L, an integer, equals the file length
      (`Linearization.cc`, `PDFDoc.cc` in poppler 24.02): it then reads the cross-references right after the first
      “endobj” in the first 1024 bytes, found without its lexer; without one there it starts at byte 0, fails and
      rebuilds the cross-references from the last copy of each object (`PDFDoc.cc` 2023–2052, `XRef.cc` 285–310).

      So the PDF is refused if startxref points elsewhere than behind that “endobj”, or there is none, and the file
      carries its length as a whole number the way Poppler reads /L: after white space or a delimiter, with an
      optional “+” and leading zeros, not followed by a digit or a point (a point makes a real, which
      `Dict::lookupInt` does not take; a minus in the middle ends the number).

      What stands after that “endobj” and whether there is a /Linearized are not looked at.

      A freshly linearized PDF has its startxref there (F.3.11) and is signed; one with an update appended has an /L
      that no longer matches and is signed too.

      The same check runs on the result of every incremental update before it is returned (`appendUpdate`, signing and
      a [drawn signature in fields](#signatures-from-others) alike), since its length can be worked out in advance and
      an /L could match only then; the numbers in /ByteRange do not trigger it, each is smaller than the length.

      The price: a PDF whose length happens to stand in it as such a number is refused as well, with a message of its
      own.

      An estimate: none of 600 signed variants of the files in `test-files` (each signed with 100 reasons of different
      length, as written and with object streams), 100 of a 400-page file made with pdf-lib and 300 unsigned files of
      different size made with pdf-lib was refused on signing again or for the first time.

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

3. The PDF view saves the signed PDF as the newest version and opens it.

   It signs what the editor shows, as the editor saves it: a signed PDF without changes stays byte for byte as it was
   opened, and changes are appended (`packages/editor-core/src/pdf-saving.ts`).

   What others change meanwhile, or while this view has no connection, the server checks: the save says how many of the
   session's changes the PDF holds and is refused if one is missing
   ([Versions from outside](collaboration-saving.md#versions-from-outside)). Without any change it also names the opened
   bytes (`If-Match`, [Files API](https://schreibzeug.app/files-api.html)): what another program writes into the desktop
   app's folder the session does not know.

`checkSignatures` reads every signature of a PDF: the digest of the byte ranges against the signed message digest, the
RSA signature over the signed attributes with the certificate the signature names (if a signed attribute holds a
certificate's SHA-256, it has to be that one), and whether the ranges reach the end of the file.

It reads PAdES and the older `adbe.pkcs7.detached`; it does not check a timestamp.

WebCrypto computes the digests of the byte ranges beside the thread, each range once per algorithm and one after the
other, so the server goes on answering while `read_pdf` checks a large PDF. In a browser without HTTPS, where there is
no WebCrypto, node-forge does it in the page.

It reads a /ByteRange only the way signing programs write it (from the start of the file, ordered, within the file, a
gap of at most 128 KB of hex, in the same object as the /ByteRange), checks at most 32 signatures and calls a
signature invalid if the gap is anything other than a hex string with only zeros after the DER signature: nothing
unsigned can ride along. /Reason and /Location are read from the signed bytes of the signature dictionary, never from
the gap; the signing time comes from the signed attributes, else from /M.

The view shows the result above the pages, with who signed, when and why; a self-signed certificate is called that,
and the chain of trust of other certificates is not checked. As soon as a signed PDF is changed, the view warns that
saving makes the signature invalid. What the save does to it: x2t appends the changes to the file, so the signature is
intact but no longer covers the whole file (“The PDF was extended after signing”); after a redaction, or in a PDF made
of selected pages, x2t writes everything anew, and the signature no longer matches (“Signature invalid”). A PDF/A is
drawn anew, without signatures. After a save that changed the file, and as soon as the session's log holds a change,
whoever made it, or while the newest version still holds one that was undone, the open view says “extended” without
checking again; only opening the file after the session has ended tells an invalid signature. If someone alone undoes
everything, the log is empty again, and the next save writes the opened bytes: the signature is valid again. With
several people an undo adds the reverse to the log and to the file, so it stays “extended”.
`e2e/pdf-signed-save.spec.ts` checks it.

A PDF can be signed several times, one person after another; every earlier signature stays valid, and Poppler's
`pdfsig` agrees (“Signature is Valid”; “Total document signed” for the last one). An earlier signature does not cover
what came after it, and the view says so: Schreibzeug does not yet check whether the later revisions only added
signatures.

The signing code (node-forge and pdf-lib, about 700 KB before compression) loads when someone
signs or opens a PDF with a signature, not with the app.

## Signatures from others

The owner of a PDF asks one or more people to sign it, each through a link of their own, without
an account ([issue #81](https://github.com/Speicherstadt/schreibzeug/issues/81)). After each
signature the server [signs the PDF itself](#the-servers-signature), and it keeps [a log](#audit-report) that ends up in
the PDF as an audit report. [Kontext](kontext-internals.md#signature-requests) can read requests over the API to send
the links, once it supports that.

“Annotate → Request signatures …” in the PDF editor, offered on a server to the owner of the file only
(`apps/web/src/editor/use-signature-requests.tsx` and the `signature-*` files beside it), lists the file's requests
and starts a new one. Changes not yet saved are saved first: the request freezes the saved version, and the dialog
shows its pages.

If the file was saved from outside meanwhile (the API, a restored version), the editor still shows another version than
the newest until the dialog is closed: the app then starts no new request (`unseen`), and the server refuses one
begun before (`409`), because its version is no longer the newest. The server also refuses one while the open session
holds another version (collab/hub.ts `storedVersion`).

Without a connection, or once the editor has to be reloaded, the app starts none either: nobody would know whether the
editor shows the newest version.

For each person a name and, optionally, an email address: when the request is made, nobody has to know yet who signs on
the spot and who through the link. Schreibzeug only shows the address in the list; without one it is stored and answered
as an empty string.

A click on a page places a field for the person chosen on the left, with its middle where the
click was, about 6 cm wide on A4; a field can be dragged, or moved with the arrow keys and removed with Delete, and
“Add field” places one without a mouse.

With two people or more, “Sign in order, person 1 first” makes each wait for everyone before them; the arrows beside a
person move them up or down, the focus moves along and a screen reader hears where they went. Schreibzeug tells no one
when it is their turn: the owner passes on the links and tells the next person, unless the server sends
[the emails](#links-by-email).

The page is the engine's picture of it (`PageCommands.render`), which the engine draws unturned (pdf/src/file.js
`CFile.getPage`; its view turns it, viewer.js `blitPageToCtx`): the dialog turns it by /Rotate and measures the fields
on what is shown, as `shownPages` in `packages/pdf-sign` reads the page, so a field lands where it was placed.

The picture shows the page's content without its form fields and annotations, which the engine draws apart; a page
inserted in the editor since it was opened has no picture yet (it has no `originIndex`) and shows as a white page of
its size.

After “Request signatures” the request is listed with a link per person to copy and pass on (or, if the server
[sent it](#links-by-email), how the email stands) or to open on this device ([below](#signing-on-this-device)), its state and each person's, with
[the reason](#decline-reason) if they declined (in order: also numbered, whose turn it is and who waits), the PDF as
signed so far to download, “Cancel request” (it asks first), its [log](#audit-report), and once it is done a link to
the signed PDF and to an audit report beside it.

With a keyboard the focus stays in the dialog at every step (the first name when the form opens, “New request” when it
closes, “No” when cancelling asks, the person moved with the arrows), and a live region above list and form says what
happened: created, cancelled, a person moved.

A copy button says by itself that the link was copied, or that copying failed and the link is to be selected by hand.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../screenshots/signature-request-dark.png">
  <img src="../screenshots/signature-request-light.png" alt="The dialog “Request signatures” in the PDF editor: a request with its state and the link for the person to copy">
</picture>

- **The request** (`apps/server/src/signing/`, tables in [Files](files-internals.md#data)) freezes the saved version the owner
  sees and works on its own copy of it: every signature is appended to that copy, and the file itself can go on being
  edited without touching the request.

  Only the owner of the file creates one (as only the owner creates [links](accounts-internals.md#links)), for up to 10 people
  with up to 20 fields each, valid for 1, 7 or 30 days.

  Before it is created, the server tries a signature in every field of the frozen PDF and refuses the request if one
  would not go in (a field off its page, an encrypted PDF, one whose certification permits no annotation, a page
  without area or whose /Rotate is no number; the dialog refuses the last two already when it reads the pages), or if
  the server could not [sign it](#the-servers-signature) now.
- **The link** is a random 24-byte token per person, shown to the owner with the request to pass on, unless the server
  [sends it](#links-by-email).

  It opens only that person's part: the PDF as the request holds it, their own fields, their name and the requester's;
  the server says nothing about the other people, though the PDF carries the signatures made before, each with its
  signer's name.

  It holds while the person has neither signed nor declined, the request is open and not past its deadline, and the
  file is not in the trash; otherwise every route answers the same `404`, so a guessed or old link learns nothing.

  Signing and declining must come from a page of this server or a trusted origin (`Origin`, `Sec-Fetch-Site` or
  `Referer`, as for sessions, [Accounts](accounts-internals.md#server)): another site that knows the link cannot sign in the
  person's name.

  A link may try to sign or decline ten times a minute, a client address make 120 requests to links a minute (the
  address as for the sign-in's rate limit, [Accounts](accounts-internals.md#sign-up), an IPv6 address with its /64 network, from
  which any connection can take a new address per request; counted in the server's memory,
  `apps/server/src/signing/throttle.ts`, at most 100,000 keys, after which the older half is forgotten: a forgotten
  link gets ten more tries for 50,000 requests of other keys, which is not worth it); beyond the limits the answer is
  `429` with `Retry-After`.
- **Signing** puts the drawn strokes into every field of the person (below), as an incremental update to the request's
  copy, and the [server's signature](#the-servers-signature) over it; the link then no longer holds.

  If two people sign at the same time, the second signature is put onto the first one's result (the copy moves on only
  from the state it was signed on). Declining ends the whole request: no other link holds.

  <a id="decline-reason"></a>The reason for declining goes to the owner of the file only (`signers[].declineReason`, the
  list in the dialog), as plain text in an area of its own, which scrolls from 11 typed lines on (wrapped lines do
  not count); not to the other people, the log or the audit report.

  Before [issue #730](https://github.com/Speicherstadt/schreibzeug/issues/730) it was stored, but shown to no one, and
  the dialog did not say who reads it. Those reasons stay hidden: `decline_reason_for_owner` is set only since then
  (migration 0014, `apps/server/test/migration-0014.test.ts`).

  In a request in order (`ordered`), a person signs only once everyone before them has (otherwise `409`, checked again
  in the transaction that records the signature); their link works from the start, shows how many are still before
  them, without names, and lets them decline at any time (`apps/server/test/signing-order.test.ts`).
- **The end:** once everyone has signed, the signed PDF becomes a new file beside the original, “\<Name>
  (unterschrieben).pdf” (numbered if the name is taken), in the same transaction as the last signature, and the
  request is completed. The [audit report](#audit-report) is in it, or in a second new file.

  The owner can cancel an open request; a request past its deadline shows as expired. The level is a simple electronic
  signature ([eIDAS](https://eur-lex.europa.eu/eli/reg/2014/910/oj), Art. 3(10)).

  What it proves is limited by who holds the links: the owner gets every link to pass on and could sign with any of
  them. The [audit report](#audit-report) says that the requester passed on the links and that nobody verified who
  used them.

The link opens `/sign/<token>` in the web app (`apps/web/src/signing/`), outside the sign-in; the server sends the
page, as every page, with `Referrer-Policy: same-origin` (`apps/server/src/security-headers.ts`), so the link reaches
no other site as a referrer.

The page says who asks to sign which PDF, under which name and until when, on which pages the person's fields are (a
button per page shows it), and names the level (above) and that it does not replace written form
([§ 126 BGB](https://www.gesetze-im-internet.de/bgb/__126.html)), which takes a qualified electronic signature
([§ 126a BGB](https://www.gesetze-im-internet.de/bgb/__126a.html)).

Beside it, on a phone below it with most of the screen, the PDF opens in the engine, read-only and without an editing
session, as the request holds it, with the signatures before.

In a request in order, someone whose turn has not come reads to open the link again when the person who asked says it
is their turn; until then “Sign …” stays off.

Otherwise it works once the PDF is open and opens the signature dialog of the editor, here without the last signature
of this browser, which may be someone else's, and without keeping the new one; “Sign and finish” sends the strokes and
keeps the dialog with the drawing open until the server has them, with the reason if it refuses; while they are on
their way it cannot be closed, since the server sets the signature all the same.

After 30 seconds without an answer it can, and says that reloading the page shows whether it was signed; until the
answer comes the page sends no second one, and a refusal that comes late is shown on the page.

If the answer is lost, because the connection breaks or a proxy gives up, the failure says so and that reloading the
page shows whether it was signed (or declined), again if another try gets no answer either; if the server refuses that
try, its reason is shown instead.

On a phone the pad is narrower but keeps its proportion, so the signature lands in the PDF as drawn; a page button
there scrolls to the PDF.

“Decline …” asks for an optional reason, says who can read it and that the request then ends for everyone, and stays
open with the reason until the server has it; closed before that, the page says that it is being sent, after 30 seconds
without an answer that reloading shows whether it was declined, and then what the dialog would have said if it fails or
the answer is lost.

Afterwards the page says what happened, with the focus on its heading, and nothing else: the link no longer holds, and
opening it again says so, as does every link that does not hold, with whom to ask for a new one.

Without a network both dialogs say at once that the server cannot be reached, and nothing is sent later on its own;
the same goes for the owner's dialog (requesting, cancelling, downloading).

If requesting or cancelling fails, it loads its list again, since the server may have done it all the same: after a
request without an answer the form says to look in the list before trying again, and a request the list shows as
cancelled counts as cancelled.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../screenshots/signing-dark.png">
  <img src="../screenshots/signing-light.png" alt="The page behind a link to sign: who asks, the pages with the person's fields, sign or decline, and the PDF beside it">
</picture>

The drawn signature goes in with `packages/pdf-sign` `addInkSignature`, as an incremental update,
so the bytes before stay as they are and every earlier digital signature stays valid.

- A field is given as a share of the page as a reader shows it: measured from the top left of the crop box cut down to
  the media box (14.11.2; corners in either order, 7.9.5; the media box if they do not meet, as Poppler and pdf.js do;
  a crop box that is not four numbers counts as absent, as they read it), turned clockwise by the page's /Rotate
  (Table 30).

  The function turns it into the page's own coordinates, so a signature drawn left to right lies left to right on
  screen, on a turned page too.
- Each field gets an ink annotation (12.5.6.13): the strokes fitted into the field with their proportions and centred
  in it, half the pen's width away from its edges (the appearance is clipped to the field, Table 95), in the dialog's
  blue and 1.2 pt wide, with an appearance stream (12.5.5) that draws the same paths, so every reader shows the same;
  flagged Print and Locked (Table 165), the name of the person in /T.

  It is a signature to look at, not a digital signature.

  The page gets an /Annots array of its own with the new annotation: an indirect array may be shared with another page
  (7.3.10), which would then show the signature as well.
- It refuses a field outside its page or on a page the PDF does not have, more than 200 fields, a drawing without
  points, with more than 20,000 points or a point further than 1,000,000 from the origin (beyond that, fitting it in
  would write NaN), a page without a readable media box, a PDF certified with DocMDP P 1 or 2, which permit no new
  annotation (Table 254), and what [signing](#digital-signatures) refuses (step 2), the check of the finished file
  included.

<a id="server-signature"></a>

### The server's signature

After each person's signature the server signs the PDF with a certificate of its own, as a further incremental update
(`apps/server/src/signing/server-signature.ts`); the signatures before stay valid. Whoever changes signed bytes later
makes the signature invalid.

Something appended later, as a further incremental update, leaves it valid, but readers show that it no longer covers
the whole file (`pdfsig`: “Not total document signed”; Schreibzeug: “The PDF was extended after signing”). The reason
names whose signature it follows (“Nach der Unterschrift von Anna Berger”).

It does not prove who the person was, and the certificate is the server's, not theirs.

- **The certificate** is the PKCS#12 file the operator sets up, otherwise a self-signed one the server makes on its
  first start and keeps in its data folder ([Installation](https://schreibzeug.app/server-setup.html#signing-certificate)).

  Readers show a self-signed one as an unknown identity: the signature still reveals a change, but no one vouches for
  the name “Schreibzeug”.
- **A timestamp** (RFC 3161) goes in only with `SCHREIBZEUG_TSA_URL`. Without it, the time in the signature is the
  server's own clock.

  The server checks what the service must have stamped, the nonce, the service's signature (RSA with PKCS#1 v1.5, or
  ECDSA) and its certificate against the one it names (2.2; compared only if it is named by its SHA-256); whether that
  can be trusted is up to whoever reads the PDF.

  If several people sign at the same moment, a signature set again on the other's result asks for a further stamp.
- **If the server cannot sign**, because its certificate has expired or the timestamp service does not answer within
  10 seconds or not as it must, nothing is recorded: the person reads what to do, the dialog keeps the drawing, and
  the link still holds for another try.

  A PDF without the signature, or without the timestamp the operator asked for, never leaves as signed.

  A new request is refused too while the certificate is not valid; the timestamp service is not asked then, because
  some charge for each stamp. The reason is in the server's log, without the service's address.
- **Requests that were open before the server signed** go on: the next signature covers everything
  in the PDF so far. PDFs completed before stay as they are.

<a id="links-by-email"></a>

### Links by email

With a mail server ([settings](https://schreibzeug.app/server-setup.html#email), `apps/server/src/mail/env.ts`) the
server sends the links ([issue #751](https://github.com/Speicherstadt/schreibzeug/issues/751)). Access and encryption come from
`@speicherstadt/mail`, the sending from nodemailer (`mailer.ts`).

- **Each email is a row** in `signature_mails` (`apps/server/src/signing/mails.ts`): who sent it, to whom, when, and
  in which language, and `planned`, `sending`, `sent` or `failed`. From the rows follow the state in the list, the log, the limit, and that a link is a
  secret: a person with a row has `token: null` in every answer to the owner, also if sending failed, because the
  email can have arrived although the answer was lost.
- **Creating does not wait.** The rows are written with the request, in one transaction; sending starts after the answer,
  one email after the other, each for 60 seconds at most (`delivery.ts`). The dialog asks again every two seconds while
  one is on its way. What was on its way when the server stopped is `failed` after the start.
- **In order** only the first person's email goes out at once; the others are `planned`. The transaction that records a
  signature makes the next person's one due (`nextMail`), and it is sent after the answer to the signer, so a failure
  cannot undo the signature. The language is that of the person who asked, kept in the row.
- **The limit** of 50 per account in 24 hours counts rows, also of files deleted since: their rows lose the person, and
  those older than a day go when the server sends its next email. An email in order counts on the day it was planned
  and again on the day it goes out; above the limit it is then `failed` and can be sent again later. When an account is deleted and its
  files go to another one, what is still planned counts for that one. There is no limit per recipient or for the whole server.
- **The address in the link** is `SCHREIBZEUG_URL`, never the `Host` of a request.
- **The text** (`letter.ts`) is the only place for what others typed: two names in quotation marks, in one line, at most 80
  characters, without control and invisible characters and angle brackets, and with a space where mail programs would
  otherwise make a link: after a dot before a letter, in an IP address, after `www.`, `@` and a colon after a letter.
  The subject is fixed. The email says that the person asking chose the names.
- **The log of the server** gets the reason of a failure without the address, the link and the password, since a mail server can
  repeat what it was sent.

The tests talk to a mail server of their own (`apps/server/test/mail-server.ts`), also to one without STARTTLS: it never
gets the password.

<a id="audit-report"></a>

### The log and the audit report

The table `signature_events` (`apps/server/src/signing/events.ts`) records per request: created, a link opened, signed,
declined, cancelled; each with the time and the SHA-256 of the PDF as it was then, for a
signature the state it was put onto (if someone else signed at the same moment, one with their signature, and the time
is taken anew). That a request ran out follows from its deadline and is no row; that an email with a link was accepted comes
from [its own table](#links-by-email). The report names the first one per person, so that its length is known before.

- **IP addresses** only with `SCHREIBZEUG_SIGNING_LOG_IP` (off by default; `loggedIp` in `routes.ts`,
  `apps/server/test/signing-ip.test.ts`): the client's address as for the [rate limit](accounts-internals.md#sign-up),
  behind a proxy missing from `SCHREIBZEUG_TRUSTED_PROXIES` the proxy's.

  Off again, the API gives `null` for stored ones too (`logOf`). They stay in the database, since the person was told how
  long, and since a setting lost by mistake would otherwise destroy evidence; the server says on start how many there
  are (`hiddenIpsNote`). [How to delete them](https://schreibzeug.app/server-setup.html#signing-log-ip).

- **Opened** is recorded for the first `GET /sign/:token` or `/content` per person, and separately for the first one in the
  requester's browser: an owner who tries a link does not hide when the person opened it.
- **A page of another site** cannot load a link in the background (`Sec-Fetch-Site`, else `Origin` or `Referer`; `403`):
  an image there would log an opening by someone who never saw the link. Sending the browser to the page itself still
  opens it, visibly. Nor can an image in a document on this server, such as a shared note (`Sec-Fetch-Dest`).

  Requests without these headers count: programs such as mail scanners, and, over plain HTTP or in older browsers, a page
  that suppresses the `Referer` and an image in a document here.
- **In the requester's browser** (`by_requester`): the request came with a session of the account that asked. Without a
  session nothing is said, which proves nothing: the owner can open a link in another browser. After a transfer the
  report names the new account, so it says “the requester at the time”.
- **Who sees it:** the owner of the file (`GET /signature-requests/:id/events`, “Log” in the dialog), not a read-only
  token, because it can hold IP addresses. A link shows its person nothing of it; the page says what is stored
  (the email address only if there is one, `hasEmail`; the IP address only with the setting or if one is still stored
  for that person from before, `logsIp`) and, in details that fold out, that the address went to the mail server
  (`mailed`), who can see it, how long it stays, and what ends up in the PDF or the report and can stay there longer (`apps/web/src/signing/stored-notice.tsx`).

  The first opening is stored by the request that loads the page, so before anyone can read this.
- **How long:** as long as the request, so until the file is deleted for good. In the trash it stays, and with a
  transferred file it moves on.
- **Requests from before the log** got what the tables knew (migration 0013): created, signed, declined, cancelled,
  without addresses.

The **audit report** (`apps/server/src/signing/report.ts`) goes into the PDF before the last signature of the server:
document, requester and the log up to the last signature, in German and English, without IP and email addresses, which
everyone who gets the PDF could read. The PDF contains every earlier state as its beginning (incremental updates), so
each SHA-256 can be checked against it: it is that of the bytes up to and including one of its `%%EOF` lines.

- **Its pages come first, its text last.** When a request is created, `addTextPages` (`packages/pdf-sign/src/report.ts`)
  appends A4 pages with a heading and a note that the report follows to the frozen copy; before the last signature `stampTextPages` puts the text on
  them as a stamp annotation (12.5.6.12) flagged Print, ReadOnly, Locked and LockedContents (Table 165). Schreibzeug's own editor
  ignores the last three: there the report can be moved or deleted, with the notice that saving breaks the signatures.

  The reason is what readers accept after a signature. ISO 32000-1 rules only certified PDFs (12.8.2.2); for others
  Adobe says “At most, form field values, additional signatures, and annotations can be changed or added”
  ([Digital Signatures Workflow Guide](https://www.adobe.com/devnet-docs/acrobatetk/tools/DigSigDC/Acrobat_DigSig_WorkflowGuide.pdf),
  3.1.1.2), and the [EU's DSS](https://github.com/esig/dss) fails a PDF whose number of pages changed (`PdfPageDifference`
  in its default policy). Neither was tried with such a PDF; `pdfsig` and `checkSignatures` look at the signed bytes only.

  pyHanko's default policy accepts no annotation after a signature, so it calls the earlier signatures of these PDFs
  invalid, as it already did for the drawn signatures.
- **How many pages** has to be known before anyone signs: the server lays the report out with every event that can
  still come and the longest file and requester names, and reckons with the worst place for page breaks, since the order in which people sign
  is not known. A page left over says that it was not needed.
- **A PDF that was signed before** (any `/ByteRange` in it) gets no pages, since readers may then call that signature invalid.
  The report is then a PDF of its own, signed by the server, with the SHA-256 of the signed PDF in it. The same goes for
  requests that were open before the report existed. With a timestamp service, that is a second stamp.
- **The font** is Liberation Sans (OFL 1.1, `packages/pdf-sign/fonts/`), embedded with only the glyphs used
  (`src/truetype.ts`), since pdf-lib embeds a font only with a further package. A PDF/A-2u with an
  output intent stays one (veraPDF).

  Characters it lacks, control and formatting characters (such as the reversal of the writing direction) and Hebrew,
  which would run the wrong way, are written as their code point: `[U+738B]`.
- **Names cannot pose as an event:** runs of spaces become one, names are indented, and in /Contents they start no
  line; more than 500 characters are cut.
- **The same text is in /Contents**, for screen readers; the editor and other readers therefore list the report among
  the comments. The report as a file of its own also has a title and a language (German).

### Signing on this device

Someone who signs on the spot, say a customer signing a delivery note on the owner's tablet, needs no link passed on
to them ([issue #106](https://github.com/Speicherstadt/schreibzeug/issues/106)).

In the list of a request, “Have them sign here” beside each person who can still sign (in a request in order, only the
person whose turn it is) opens that person's link in a new tab (`SignHere` in `signature-request-list.tsx`); its
accessible name adds the person and that a new tab opens, an icon shows the latter.

It is the page described above: the PDF to read and sign, nothing of the editor, on a phone or a tablet as well. The
owner hands over the device, the person signs, and the owner closes the tab.

Back in the editor's tab, the list loads again, the live region says who has signed or declined, and the focus that
lay on the vanished link goes to the state of the request.

The browser stays signed in, and the editor's tab stays open behind the new one: someone who switches tabs or types an
address reaches whatever the owner can. The dialog says so above the list as long as someone can sign here: hand over
the device only for signing, and close the new tab once the page says “Signed”.

On a phone the link is 44 px high; from a tablet's width on, link, copy button and “Have them sign here” stay together
at the right end of the person's row. Everything else works as for any request.

What the result shows and what it does not:

- The PDF holds the date and time of the signature in /M of the ink annotation (ISO 32000-1,
  12.5.2) and as text in the audit report.
- The server keeps the SHA-256 of the frozen PDF and of the signed one, and when each person signed.

  [The log](#audit-report) shows the SHA-256 of the frozen PDF and of the state before each signature, not that of the
  finished one; the API gives that one (`GET /files/:id/versions`). The log and the audit report also say when the
  browser was signed in as the requester, as it is here.
- A reader recognizes a later change by the [server's signature](#the-servers-signature): changed bytes
  make it invalid, and something appended is shown as not covered.
- The name of the person is the one the owner typed in. Signed on the owner's device, nothing tells the owner's hand
  from the person's: the PDF shows a drawing, not an identity.

  The level is the simple electronic signature named above, not a qualified one.
