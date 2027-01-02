<a id="pdf-editor"></a>

# The PDF editor, inside

For developers. For using it, see [PDFs](https://schreibzeug.app/pdf.html).

Schreibzeug opens a PDF in the engine's PDF editor, in the browser, without a Document Server, and saves it back as a
PDF.

What you can do with it: search its text, fill in forms, add notes and text boxes, mark up text (highlight, underline,
strike through), draw freehand and shapes, sign, permanently redact areas, rotate, insert and remove pages, append
another PDF, save pages as a PDF of their own, print and download.

How the engine reads and writes the file is described under [The engine](engine.md#pdfs).

On a phone held upright, the pages get the full width of the screen: the
page thumbnails beside them go away (a media query in
`engine/frame/editor/pdf/main/index.html`, below the width the app
assumes for a phone, `apps/web/src/editor/use-mobile-view.ts`), and rotating or removing a page acts on
the visible page.

A PDF opens with its widest page filling the frame, less a margin.

A fitted zoom, to the width or to the whole page, never goes below 5 % (`packages/editor-core/src/pdf-zoom.ts`), also
in a frame that is almost all margin, such as beside the comments on a phone: the engine throws when it draws form
fields or notes on a page without size.

Zooming out below 50 % ends at the zoom that fits the whole page.

## Opening and saving

A PDF opens like any other file: from the file list to `/edit/:id`, where the editing page picks the PDF view
(`apps/web/src/editor/pdf-view.tsx`). `packages/editor-core` `openPdfDocument` (`src/pdf.ts`) hands the editor the
file's own bytes; there is no conversion.

On save it asks the editor for its changes since opening and has x2t write them into this file (`savePdf`); so every
save is a whole PDF and a new version on the server, as with Office files. The engine writes
something even without changes, such as fields without an appearance; a signed PDF without changes is therefore saved
and downloaded as it is, byte for byte, so that its signature stays valid (`src/pdf-saving.ts`).

The engine writes every form field without an appearance anew, but it cannot do that for a signature field
(`pdf/src/forms/signature.js` has no `WriteToBinary`), and the save would fail. `keepSignatureFields` in
`src/pdf-unreadable.ts` leaves these fields out of the changes, so they stay in the file as they are, signed or empty.

Saving leaves the form field or text box being typed into (`CHtmlPage.Save` → `BlurActiveObject`), so while a form's
text field or combo box or a text box annotation is active for typing (`isTyping`), this person's editor does not save
on its own; it saves once the field or box is left.

“Save” and Ctrl+S do not wait for that and end the typing, once the font of the text is there
([Copying and pasting](#copying-and-pasting)); a word that an input method has not confirmed yet is taken over first
(`finishWordBeforeSave` in `src/pdf-keyboard.ts`).

With two people, the engine does not take over a word from an input method, confirmed or not, when a form field is
left; `keepComposedWord` has it entered like typed text, as with one person.

While the engine waits for the relay, or when someone joins in the middle of the word after the undo of a note, the
word stays as it is, without the check of the field's length. A check box, button or list is taken over on the click
and does not hold the save back.

“File → Download” downloads this PDF; “Print” prints it through the browser, as with Office files
([Engine](engine-documents.md#pdf-and-printing)).

In a PDF from another program, a note or reply may lack its text, its date or the end of the date (ISO 32000-1, Tables
164 and 170, 7.9.4), and a reply may answer another reply (`IRT`, Table 170).

The engine alone stops reading at a reply without a date down to the second and at an answered annotation without a
text; it skips a reply to a reply, or one that stands before what it answers, and the next save deletes it from the
file.

`src/pdf-replies.ts` attaches every reply to the top annotation of its thread, takes a missing text as empty,
completes a partial date with the defaults of 7.9.4 and leaves a missing one empty (`pdf/src/document.js`
`private_AddAnnotsByInfo`, `ReadAnnotReplyJSON`; `pdf/src/viewer.js` `Save`); `e2e/pdf-foreign-replies.spec.ts` checks
it.

If one detail of an annotation makes the engine fail, it stops reading, and the list would be missing every comment.
`src/pdf-unreadable.ts` reads that annotation again without this detail (`pdf/src/document.js` `ReadAnnotFromJSON`).
Two such details are known: line endings (`LE`) on a polygon, which Table 178 has for polylines only, and a link to a
page that does not exist.

The save leaves both in the file. Some of these links already stop the engine before that, while it takes the
annotations out of the file; then the list stays empty. If that happens only on saving, when the engine compares the
file with the document (`pdf/src/viewer.js` `Save`), what it read on opening counts.

After 1000 annotations read again it gives up, so that a small file cannot hold up the tab; the list is empty then,
too. A stamp without an appearance that the engine wants to draw anew but cannot (`CreateStampRender`) is read without
a drawing and stays in the file as it is until someone changes it.

The engine writes every other stamp without an appearance anew on save, and unless its `OMetadata` has an `InRect`, it
loses its place and size there. `e2e/pdf-unreadable-details.spec.ts` checks it.

A polygon or polyline without a whole point (`Vertices`, required by Table 178) stops the engine while drawing
(`pdf/src/annotations/polygon.js`, `polyLine.js` `RefillGeometry`), and the PDF does not open. `src/pdf-shapes.ts`
gives it one point at the corner of its frame, so that its comment is listed and stays in the file.

If the shape has an appearance stream (`AP`), that is what one sees, and the shape stays in the file as it is until
someone changes it; otherwise nothing is drawn, and the save writes that point too (`base.js` `IsNeedWriteOnSave`). A
cloudy border (`BE`) fails on a repeated first point as well (`circle.js` `generateCloudyGeometry`), so repeated
points are left out.

Its strength (`I`) is optional; with none, the engine never finishes drawing a polygon or rectangle, so it is read as
0.5. `e2e/pdf-foreign-shapes.spec.ts` checks it.

When someone deletes the comment on a marker or shape, the engine leaves its text out of the save, and the old one
stayed in the file (`pdf/src/annotations/base.js` `RemoveComment`, `WriteToBinaryBase`).

`src/pdf-removed-comments.ts` writes an empty text over every one that is still in the file, also on pages someone
else has appended, and takes a shape with an empty text for one without a comment; `e2e/pdf-removed-comments.spec.ts`
checks it.

An annotation has one author: whoever writes the first comment on it takes the place of whoever made it. When that
comment is undone or deleted before the file is opened again, the marker or shape gets the earlier name back
(`src/pdf-notes.ts` `removeTextWithComment`, `e2e/pdf-comment-author.spec.ts`).

<a id="commenting-not-designing"></a>

## Annotating, not designing

The editor opens in annotation mode, the way web-apps opens a PDF (`pdfeditor` `Main.js`: annotate,
`asc_setRestriction(View)`). In it, forms are filled in, annotations added and pages rotated, inserted and removed;
the page content and the form's fields stay as they are.

Without it, the editor is the form designer: every field shows its name, and a click selects the field to move it.

## The tools

| Tool | Engine call (pdf/api.js) |
|---|---|
| select, move page (hand) | `asc_setViewerTargetType("select" \| "hand")` |
| highlight, underline, strike through | `SetMarkerFormat(ANNOTATIONS_TYPES.Highlight …, true, opacity, r, g, b)`, off: `SetMarkerFormat(undefined, false)`; the engine ends it with `asc_onMarkerFormatChanged` |
| freehand | `asc_StartDrawInk(pen)`, off: `asc_StopInkDrawer()` |
| rectangle, ellipse, line | `StartAddAnnot(ANNOTATIONS_TYPES.Square …, pen, true)`, off: `StartAddAnnot("", undefined, false)`; ended: `asc_onStartAddShapeChanged(false)` |
| text box | `AddFreeTextAnnot(FREE_TEXT_INTENT_TYPE.freeText)` on the visible page; the document gets the focus, so typing goes into the new box |
| note | `asc_addComment(data)`: the comments panel, as in the other editors; a note is a text annotation on the page being read when it was begun, or on the page that was right-clicked. That also holds after a click on a link, which the engine would otherwise write the text into. The engine would take whatever page lies under the last pointer position; that is often another one once the panel has narrowed the pages, or before anyone has clicked into them (`pdf/src/document.js` `AddComment`, `src/pdf-note-page.ts`) |
| redact | `SetRedactTool(true)` draws boxes; `ApplyRedact()` removes what lies beneath them from the page (`drawingfile.wasm` `RedactPage`), and on save the page is written without it. The older versions of the file still contain the original, and anyone allowed to open the file may open them too ([Files](https://schreibzeug.app/files.html)): share a redacted PDF as a new file (download it or save the pages separately) |
| rotate, insert, remove pages | `asc_RotatePage(±90, pages)`, `asc_AddPage(position)`, `asc_RemovePage(pages)` after `asc_CanRemovePages`; on the pages selected in the thumbnails (`getSelectedPages`) or the visible page |
| undo, redo | `Undo()`, `Redo()`; `asc_onCanUndo`, `asc_onCanRedo` |

The engine starts with the hand (`pdf/src/viewer.js` `onDocumentReady`), the toolbar with “select”; so `contentReady`
sets “select” when a PDF opens, also when it is only shown and has no toolbar. While text is marked, the engine
scrolls on when the mouse leaves the pages.

After a double click it would keep doing so until the next single click; `src/pdf-autoscroll.ts` lets it scroll only
while the mouse button is down.

The answers to a note are annotations of their own in the file. The engine knows a note and its answers by the id in
`UserData`, so `src/comments.ts` hands it back with every change; without it the note would be stored again as an
answer.

The engine would number new answers on its own, differently for each person, and could then take an answer for one
that is already there; so a new entry comes with a GUID, which the answer keeps for everyone (`shareAnswerIds`).

It also reads answers without their place on the page and would write them back into its corner once the thread
changes; `keepAnswerPlaces` hands the place over.

The engine keeps whether a note is resolved in the note's own `State`, on a text box, marker or shape in the `State`
of its answers, which it doesn't read back. For “reopened” it sets “Unknown”, which x2t leaves out, so the old
“Accepted” would stay in the file.

`src/pdf-notes.ts` reads the answers' `State` and writes “None” instead (ISO 32000-1, Table 171). A marker or shape
without answers has no place for it: resolved there, it is open again after the next opening.

While a form's text field or combo box or a text box is open for typing, the engine writes into a history of its own
that the others do not get (`pdf/src/document.js` `SetLocalHistory`).

`editor-core` therefore changes and removes comments in the document's history, and “undo” goes on there once nothing
typed into the field is left; when several people edit, it closes a form field for that.

What others change meanwhile stays out of the field's history, and when “undo” closes the field, it shows its value
again, also one that someone else has written into it (`src/pdf-history.ts`).

## Signing

“Sign” opens a dialog (`apps/web/src/editor/signature-dialog.tsx`) to draw the signature with the mouse, a pen or a
finger (on a narrow screen the pad is shown smaller and the points are scaled back to it), or to take the one last
used in this browser (stored as strokes in `localStorage`, only there).

The strokes go onto the visible page as a freehand annotation, sharp at any size, about 6 cm wide (a tall drawing at
most about 3 cm high) in the middle of the visible area, and can be moved and resized there
(`packages/editor-core/src/pdf-signature.ts`).

It is built the way the engine's document builder builds one (`pdf/apiBuilder.js` `Api.CreateInkAnnot`: annotation
properties, a solid border in the width and color of the pen, `SetInkPoints`), in one step of the history. It is a
signature to look at, not a digital signature with a certificate.

An image of a signature would be an image stamp, but this engine cannot create one: `CPDFDoc.AddStampAnnot` reads the
stamp appearance, which an image stamp lacks, and throws an error, and with that worked around, the WebAssembly build
of x2t hangs while writing the stamp. So the dialog offers only drawing.

On save it still hands x2t the document's images in “media/” next to the changes file, for changes that refer to
images.

## Pages between files

“Pages → Append PDF…” adds the pages of a PDF from your computer at the end, the way pages pasted into the thumbnails
come in (`CPDFDoc.MergePagesBinary` in one step of the history); forms and annotations of both files remain.

“Save as new PDF” turns the selected pages, with whatever was changed on them, into a PDF (`CPDFDoc.GetPagesBinary`,
which `drawingfile.wasm` `SplitPages` writes) and saves it next to the file as “\<Name> – Pages 1–2.pdf” (in “My files”
if the folder belongs to someone else).

## E-invoices (ZUGFeRD)

A ZUGFeRD or Factur-X invoice is a PDF for humans with the invoice for machines attached as XML (CII; an XRechnung or
a UBL invoice can be attached the same way).

When you open such a PDF, you see a card above it: number and date of the invoice, who sends it to whom, net, tax and
total, what is due by when; “Details” adds IBAN, payment reference, VAT ID, service period and the line items.

“Download XML” delivers the attached XML as it is, for accounting software that wants it on its own. The card shows
what the XML says, not what the page shows: a change to the PDF does not change the invoice data, and the card says
so.

`packages/einvoice` delegates PDF attachment extraction and CII/UBL XML reading to
`@speicherstadt/einvoice` (zero Node built-ins, errors as values):

- `extractEmbeddedXml` searches the `EmbeddedFiles` name tree, `/AF` of the catalog (PDF/A-3) and,
  if both turn up nothing, every file specification, and prefers `factur-x.xml`,
  `zugferd-invoice.xml` and `xrechnung.xml` over other XML attachments. An attachment is unpacked to at most
  32 MB.
- `readInvoiceXml` reads CII (ZUGFeRD 1 and 2, Factur-X, XRechnung CII) and UBL (Invoice, CreditNote) with
  fast-xml-parser, without namespace prefixes; amounts in cents as integers, credit notes negative.

  XML it cannot read yields the reason, and the card shows it next to the download.

On save the attachment stays: x2t writes the changes into the PDF itself (see “Opening and
saving”), and `e2e/pdf-invoice.spec.ts` reads the invoice back from the saved file after rotating
a page. How ZUGFeRD invoices are created from a text document is described under
[E-invoices](https://schreibzeug.app/e-invoice.html).

## Text recognition

A scanned PDF consists of images of pages: its words can be neither searched nor copied.

When you open one, you see a notice above it (“This PDF consists only of images…”), and “Recognize text” there or
under “Pages → Recognize text (OCR)…” recognizes the text with [Tesseract](https://github.com/naptha/tesseract.js)
(Apache-2.0) in a worker of the page, German and English, and saves the PDF as a new version.

It looks as before; the text lies invisibly over the page, where its letters are.

- Which pages: `packages/pdf-ocr` `textlessPages` reads the saved PDF with pdf-lib and takes the pages whose content,
  including the form XObjects it draws, shows no text (no `Tj`/`TJ` in a text object).

  Pages with text stay as they are, so a second pass finds nothing to do.
- The page images: the engine renders each of these pages at 300 dpi, unrotated and without
  annotations (`PageCommands.render` → pdf/src/file.js `CFile.getPage`); Tesseract gets them as
  PNG, because its loader does not recognize the frame's canvas elements as canvas.
- The text layer: `addTextLayer` sets each word in Helvetica, text rendering mode 3 (invisible, ISO 32000-1 9.3.6), at
  the position and height of its box in the image and stretched to its width (`Tz`), the way OCRmyPDF does it;
  Helvetica is not embedded, since invisible text is never drawn.

  Characters WinAnsi has no code for become “?”.
- Nothing leaves your computer: tesseract.js would load its core and the language models from a CDN;
  `apps/web/ocr-plugin.ts` serves them from the app under `/ocr` instead (the core built with and without SIMD,
  `tessdata_best` integer models of `deu` and `eng`, together about 16 MB), and the desktop app has them offline.

  They load when text is recognized, not with the app.

A digitally signed PDF is not changed: the text layer would break the signature.

## PDF/A

“File → Download as PDF/A” delivers the PDF with the changes made as PDF/A-2 for archiving, as “\<Name> (PDF-A).pdf”;
the saved file stays as it is. x2t redraws the PDF into a PDF/A (`X2tConverter/src/lib/pdf_image.h`: with `m_bIsPDFA`,
a PDF is not copied into a PDF), with the changes file applied first, as on save, and the fonts the engine drew it
with in `m_sFontDir` (`print.ts`).

Text documents, spreadsheets and presentations have the same menu item ([engine](engine-documents.md#pdf-and-printing)).

The PDF/A embeds every font, as it must.

One limit: x2t embeds TrueType and OpenType fonts, but not bare Type 1 and CFF data (`PdfFile/PdfWriter.cpp` `GetFont`).
Text in those becomes outlines: it cannot be searched or copied. That goes for the 14 standard fonts a PDF may leave out
(Helvetica, Times, Courier and their styles, Symbol, ZapfDingbats; x2t has its own copies) and for embedded Type 1 and
CFF fonts, as LaTeX, Distiller and Ghostscript write them.

For the outlines x2t opened the font by its name and got one of ours, so every letter became another one (#788).
`engine/scripts/draw-with-own-font.ts` has it open the font's own file instead; it aborts if a new x2t has the place
differently (`e2e/pdf-a-fonts.spec.ts`). Text in these fonts drawn with an outline (text rendering modes 1 and 2, often
used for artificial bold) takes another path in x2t (`PathCommandDrawText`) and is still missing in the PDF/A.

## Pens

Pens are `asc_CStroke` objects, the way web-apps builds them (`Toolbar.js`
`onInsertShapeComment`): a solid color, a width in millimeters, opaque. Only one
tool is on at a time; switching ends the previous one the way it was started. The last page cannot
be removed; the toolbar says so.

## Typing into forms

The editor looks up a font for every new character and loads it while you type. Until it is there, the engine drops
every further key (`common/text_input2.js` `checkTextInput`, `onKeyDown`), so with fast typing the second key got
lost.

When a PDF opens, `preloadTypingFonts` has the font selection collect the fonts for the characters of German and
English texts and loads them, as the first key would; any other character that needs a font still costs the keys after
it.

For a line break and to measure a space, the engine looked for Korean fonts as well, and the form field could drop the
one key at which it noticed (`pdf/src/document.js` `getTextController` → `checkFieldFont`).
`skipFontsForControlCharacters` and [`skipFontsForMeasuring`](engine.md#opening-fast-on-a-phone-too) have it look for
none.

Tab jumps to the next field; `editFieldAfterTab` (`src/pdf-fields.ts`) lets Delete, Backspace, Home and End work there
if you can type in the field, which the engine only allows after a click.

A form's JavaScript (format, keystroke, calculation and link actions) does not
run, so a field formatted by script shows its raw value; the saved PDF keeps the scripts
([Code in documents](engine.md#code-in-documents-does-not-run)).

## Links

A click on a link, or on a button with an address, opens http, https and mailto addresses in a new tab;
other addresses open nothing. In a [text document](engine-documents.md#links) it takes Ctrl+click. On the page behind
a link to sign, links in the PDF open nothing.

- **The answer is always “don't open”:** the engine asks with `asc_onOpenLinkPdfForm`, and until it gets an answer it
  sends nothing to the others and never reports the PDF as saved.

  It would open any address itself, so the app does it (`src/pdf-actions.ts` `pdfLinkOpens`).
- **Only after a click:** a PDF can also ask when the mouse passes over a button, and the engine asks on a
  right click on a button as well.
- **An action that fails** would count as a [failed engine](engine-interface.md#when-the-engine-fails), so
  `finishFailedActions` ends it and the next one runs. `resetKnownFields` leaves out fields that “reset”
  names but the PDF doesn't have.

<a id="copying"></a>

## Copying and pasting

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
open (`textArrived` in `src/pdf-typing.ts`).

If it does not come within 30 seconds, they fail with a message instead: the field stays open and still gets its text.
A font that fails to load is given up after three attempts, and the text is entered without it. Whoever leaves the
document meanwhile waits five more seconds; then the rest is saved without the text.

A paste the engine puts off until the page is drawn counts as well (`postponedPastes`). While text waits, the status
says that it is not saved, and closing the tab asks first (`followArrivingText`); whoever leaves waits no longer than
those five seconds.

Whoever leaves the field during the wait, for example with a click into the next one, still gets pasted text into the
field they pasted it into: it is entered right before the engine leaves the field (`src/pdf-paste.ts`) and drawn once the
font is there. The engine alone would enter it into whatever field is open by then.

`src/pdf-field-text.ts` corrects three more things about the text of form fields:

- **A field with a character limit** (`MaxLen`) keeps the beginning of a longer text, as when typing. The engine cuts
  off the front (`pdf/src/forms/text.js` `clipEnterChars`). Line breaks count, as they do when the field is left.
- **Characters beyond U+FFFF**, such as emoji and rare Chinese characters, stay what they are. The engine puts text
  together with `String.fromCharCode` when it reads it (`word/Editor/Run.js` `Get_Text`) and when a field is left
  (`UpdateDisplayValue`), which turned U+1F600 into U+F600.

  It also counts the selection in UTF-16 but places it by characters (`CalcDocPos`), so the editor failed on the next
  key or composed letter behind an emoji.
- **A multi-line field without scrolling** always has room for one line, even if its font is higher than the field.
  The engine only compares the heights (`IsTextOutOfForm`) and took back every letter.

  A second line that does not fit is still refused. An automatic font size (0 in the file) gets smaller first, down to
  about 1 pt.
