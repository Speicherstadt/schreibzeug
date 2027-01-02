<a id="engine-documents"></a>

# Text documents in the engine

For developers: the engine calls behind the text editor.

## Mail merge

“Mail merge” in the text editor: a letter with merge fields and a spreadsheet of recipients become
a new document with one letter per recipient, each after a page break, stored next to the
letter as “<Name> – Mail merge.docx” (`apps/web/src/editor/use-mail-merge.tsx`).

- **Recipients:** “Select recipients…” takes a spreadsheet from your own files or from the computer: .xlsx (its first
  sheet, read by `packages/ooxml` `xlsxRows`, dates and numbers as German text), .ods and .xls (converted to an .xlsx
  by x2t first) or .csv (`decodeCsv` in `src/csv.ts`; UTF-8 or Windows-1252, as German Excel writes them).

  The first row names the fields; a column without a name or a spreadsheet without recipients is rejected with a
  reason. The engine gets them as a list (`word/api.js` `asc_StartMailMergeByList`); they live in the session, not in
  the document.
- **Fields:** the bar above the letter puts a field at the cursor (`asc_AddMailMergeField`, a MERGEFIELD that shows
  «Name» and that Word reads too) and names the letter's fields that the spreadsheet lacks.

  Word writes merge fields as complex fields (`w:fldChar` … `MERGEFIELD Name` … `w:fldChar`); the engine reads them
  but only merges simple ones (`word/Editor/Document.js` `Register_Field` → `m_oMailMergeFields`), so in a .docx the
  complex merge fields are turned into simple ones before opening (`w:fldSimple`, same instruction and same result)
  (`packages/ooxml` `simplifyMergeFields`).
- **Preview:** shows the letter for one recipient (`asc_PreviewMailMergeResult`); the engine does not
  let you edit the letter meanwhile.
- **The letters:** `CDocument.Get_MailMergedDocument` copies the letter once per recipient, replacing the fields as it
  goes.

  The engine's own download sends this to the Document Server; here it is written in the binary format
  (`AscCommonWord.BinaryFileWriter`, like `asc_nativeGetFile`) and converted by x2t, with the letter's images, to a
  .docx (`src/word-mail-merge.ts`).

`e2e/mail-merge.spec.ts` merges `test-files/einladung.docx` (merge fields from Word) with
`test-files/empfaenger.xlsx`, adds a field, pages through the preview and reads the
saved letters; a second test takes a Windows-1252 CSV from the computer and checks the warning for
fields the spreadsheet lacks.
Two more let a spreadsheet fail to load and check that the dialog says why and takes another try.
`e2e/editor-failures.spec.ts` does the same for a broken spreadsheet, a file gone from the computer and a folder that does
not load.

## Comments

`src/comments.ts` reads and writes `asc_CCommentDataWord` (`word/api.js`) the way web-apps does
(`common/mobile/lib/controller/collaboration/Comments.jsx`). A comment carries two times: `Time`,
the local time written as if it were UTC, and `OOTime`, real milliseconds; Schreibzeug keeps a time
in milliseconds and writes both.

| Command | Call in the engine | Event back |
|---|---|---|
| add (to the selection) | `asc_addComment(data)`, then the selection is ended (below) | `asc_onAddComment(id, data)` |
| reply, resolve | `asc_changeComment(id, data)` with the whole comment and all replies | `asc_onChangeCommentData` |
| delete | `asc_removeComment(id)` | `asc_onRemoveComment` |
| go to | `asc_selectComment(id)`; in a presentation `asc_showComment(id)` | – (in a presentation `asc_onShowComment`) |
| – | `asc_showComments(false)` on content ready marks commented text | `asc_onShowComment(ids)`, `asc_onHideComment` |

In a text document a comment with a quote has a place in the text, one without belongs to the whole document
(`word/Editor/Comments.js` `IsGlobalComment`) and goes to `word/commentsDocument.xml`, which only this engine reads. A
place without text has an empty quote, so `readComment` keeps `""` and `null` apart.

The engine itself puts a new comment on the whole document where no text is beside the cursor, or on a selected
picture or text box; `src/comment-place.ts` lets it set the place there.

The engine splits a run at the cursor or the drawing and replaces what follows by a copy (`word/Editor/Run.js`
`Split2`): two people at once double it, and a text box loses the comments in it. So where something follows, the
marks go around the whole element of the paragraph, usually the run with all its text.

Empty headers, footers and notes keep the whole document, because Word ignores the marks there (see below). The same
goes for a content control without text at the cursor, around paragraphs or within a line: LibreOffice 24.2 does not
open a file with comment marks in a control around paragraphs when no text comes before their end.

The engine leaves the commented text selected; in a text document without a selection it selects the word at the
cursor itself (`word/Editor/Document.js` `AddComment`). Typing on would replace it, in a text document together with
the comment.

So where text is selected, `MoveCursorRight(false, false)` ends the selection: of the logic document in a text
document, of the text being edited in a presentation, whose logic document would lead from a table's fully selected
cell into the next one.

With several cells selected on a slide there is no such text, so it is the table's own, which goes to the end of the
last one. `asc_RemoveSelection()` would leave a text box.

`asc_onChangeCommentData` only updates a comment that is in the list.

A PDF needs a closer look (`src/pdf-comments.ts`): when a note is undone, the engine reports it as removed
(`pdf/src/history/documentChanges.js`) and then once more as changed, and it has to stay away; but a comment on a text
box from an appended PDF reaches the others, and comes back with redo, only as changed (both
`pdf/src/history/annotsChanges.js`).

So there the comment is added if its annotation is in the PDF (`GetAnnotById`, `pdf/src/document.js`).

On opening, the engine reports every comment in the file with `asc_onAddComment`; a comment carries
the name of the account that wrote it.

The engine refuses a new comment while the connection is lost, in a text document also while someone else is writing
in that paragraph or where a content control locks its content, and in a presentation while someone else has locked
the slide.

`asc_addComment` then returns `null` in a text document, `false` in a spreadsheet and `undefined` in a presentation or
a PDF. `add` in `src/comments.ts` returns `null` for all of them, and the sidebar keeps the text and the focus in its
field and says so. Two cases need a look of their own:

- On a sheet whose objects are protected, the spreadsheet engine drops the comment without `false`
  (`cell/model/CellComment.js` `addComment`), so `cellCommentApi` asks `asc_getProtectedSheet()` first.

  It also drops one on a cell that already has a comment, so `commentOfCell` looks for that first, the way the engine
  does. `existing` names it, and the sidebar shows it right below the field.
- A PDF engine that takes the text for a selected annotation returns `undefined` too; it is taken if the comments
  changed.

  The engine does not report the text that fills an empty one, neither when it is written
  (`pdf/src/annotations/base.js` `SetContents`) nor on redo and for the others (`pdf/src/history/annotsChanges.js`
  `CChangesPDFAnnotContents`). A note can have an empty text, and so does a shape or highlight that has answers but no
  text (`src/pdf-replies.ts`). `pdfCommentApi` in `src/pdf-comments.ts` sends the comment in one step, like the first
  one on a shape.

For an open note of a PDF the engine reports `undefined` instead of `false` as "resolved"
(`pdf/src/annotations/text.js` `GetAscCommentData`), and `undefined` reaches the others as true
(`common/Drawings/Metafile.js` `WriteBool`): a reply, or undoing a change to the note, could mark it as
resolved for them. So `src/pdf-notes.ts` makes the engine report `false`.

The presentation engine speaks the same calls and events (`slide/api.js`, `asc_CCommentDataSlide`,
exported as `Asc.asc_CCommentData`), but its `asc_selectComment` does nothing; `asc_showComment` goes to the
comment's slide. A new comment belongs to the current slide, and `asc_showComments()` on content ready
shows the comment markers on the slides.

To move a slide, the engine takes it out and puts the same one back in (`moveSlides`, and `shiftSlides` for dragging).
Taking it out removes its comments as changes of their own (`removeSlideByObject`), so they would be gone for everyone
and in the file.

`src/slide-move.ts` leaves out that step while a slide moves; deleting a slide still takes its comments with it.

The spreadsheet engine has the same comment fields (`cell/model/CellComment.js` `asc_CCommentData`), but puts a new
comment on the whole workbook as long as its document flag is not false; so the editor sets it to false, and the
comment goes to the active cell, whose reference the comment reports as its quote.

A new comment has no ID from `asc_addComment` there; the ID comes with `asc_onAddComment`. Besides the single events
it reports lists: the comments of a sheet on opening and when it is shown (`asc_onAddComments`), moved ones
(`asc_onChangeComments`) and removed ones (`asc_onRemoveComments`).

A comment's ID starts with `sheet<id>_` for its sheet (`asc_getWorksheetId`), and the sidebar shows the comments of
the sheet on display, the way web-apps filters them. `asc_showComments(false)` marks commented cells. The engine does
not go to a resolved comment, which it does not mark, so `src/cell.ts` shows resolved ones for the jump.

A .docx may have the marks of a comment between paragraphs instead of in one (ISO/IEC 29500-1,
`EG_RangeMarkupElements`). x2t still reads them there, but the engine reads them only inside a paragraph
(`word/Editor/Serialize2.js`): the comment is in the sidebar without the text it marks and gone after the next save.

So before a .docx is converted, `prepareComments` (`packages/ooxml`) moves a start into the next paragraph and an end
into the one before. The same happens to a comment without a start or an end, the way LibreOffice writes one on a
place without marked text; `prepareComments` adds what is missing.

If a comment is there more than once, as after a template with a loop, it adds or moves marks only for the first, and
not even those when another paragraph already has them: with two starts of one comment in paragraphs, the engine
crashes while typing.

A part with XML comments, CDATA or a document type, or with a prefix other than `w:`, stays as it is, and such a
comment is still lost.

x2t writes the marks of a comment on text in a header, footer, footnote or endnote into that part of the .docx, but no
relationship from there to `word/comments.xml`, and LibreOffice 24.2 does not open such a file at all. So every .docx
from the converter (`apps/web/src/editor/engine.ts`) goes through `repairComments` (`packages/ooxml`), which adds it.

The standard allows comments in these parts; Word ignores their marks
([MS-OI29500, 2.1.316](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/84a35ef3-9c12-4b59-ab4c-4a88f520d06c)).
LibreOffice 24.2 does not open a .docx either in which a comment mark follows an empty content control around
paragraphs before any other text.

If such a control holds a single empty paragraph, `repairComments` puts four no-break spaces into it, the engine's
placeholder for controls without a prompt text of their own, so it still counts as empty.

If it holds more, such as a comment mark, a picture, a table, a section break, several empty paragraphs or a font
format, it gets a character without width instead, in that format, because the engine deletes a placeholder with
everything around it as soon as someone types.

Date, list and picture controls, checkboxes, building blocks and citations stay as they are; LibreOffice reads those
empty. Still unreadable: a mark before a footnote or endnote reference in the control, and a mark in another part or
outside the text box that the empty control ends.

From an .odt x2t reads the marks of a comment only when a new run of text follows. LibreOffice keeps the text around a
comment in one run, so the marks got lost, and the comment with the next save.

So before an .odt is converted, `withOdtMarks` ends the run after each mark, starts the spans around it again so the
text keeps its styles, and gives a comment without marked text the end it lacks.

It leaves some comments as they are, and they still get lost: those in text boxes and shapes, and all in headers and
footers when the text may come back to a page style, such as portrait, landscape, portrait, a page break after
landscape, or left and right pages in turn.

With marks there, the engine crashes when someone types, because it has the text around the marks more than once.
Headers and footers get their marks when the text has one page style, or a first page and then one other.

A part with XML comments, CDATA, a document type or processing instructions stays as it is as well, and so does one
over 32 MB or with more than 50,000 marks. x2t writes neither replies nor “resolved” into an .odt: a reply becomes a
comment of its own, and a resolved comment is open again.

In an .odt x2t writes a header or footer into several page styles, but a comment in it whole only into the first and
just its end into the others. LibreOffice 24.2 does not open that either, and shows no comment of a page style the
text does not use.

So `repairOdtComments` moves the comment to the same place in the one the text uses and takes the loose ends away. It
compares each header and footer on its own; where they differ before the comment, it starts right before its end and
marks no text.

A comment without an end moves only to a header or footer with the same content. It also loses its name, the way
LibreOffice writes it: x2t alone would wait for the end of a named one and lose its place. A file in which x2t left a
comment empty or put one inside another stays as it is.

All four editors share the commands (`src/comments.ts`), the state (`src/comment-state.ts`) and
the sidebar (`apps/web/src/editor/use-comments-panel.tsx`). `src/comment-changes.ts` replaces how the engine applies,
undoes and redoes a change to a comment, and `src/comment-wait.ts` lets commands on comments wait while the engine
takes no edits; see [Collaboration](collaboration-editing.md#comments).

`asc_onDocumentModifiedChanged` carries no value (`word/api.js` `SetDocumentModified` sends it
without one); like web-apps (`documenteditor/mobile` `Main.jsx`), `editor-core` reads
`isDocumentModified()` when it arrives.

The style names are the engine's English ones (`Normal`, `Heading 1`), as they appear in the .docx;
the toolbar shows the built-in ones in the interface language (`apps/web/src/toolbar/style-labels.ts`). The
list presets are the first bullet and numbering presets of web-apps (`documenteditor/mobile`
`store/textSettings.js`), in `src/lists.ts`; the color palette is Word's ten standard colors.

The engine takes target values, not toggles; so a toggle command first reads the current state.

## Page layout and spacing

The “Layout” menu sets the orientation, the paper size and the margins of the section at the cursor; “Format” and the
toolbar set the line spacing and the indent of the paragraphs (`src/layout.ts`).

The choices are those of web-apps (documenteditor main `view/Toolbar.js`: A4, A5, Letter, Legal; margins normal,
narrow, moderate, wide; spacing 1 to 3 lines), and so are the calls (`controller/Toolbar.js`):
`change_PageOrient(isPortrait)`, `change_DocSize(width, height)` with the portrait size (the engine turns it for a
landscape page), `asc_SetSectionProps` with an `Asc.CDocumentSectionProps` in which only the margins are set
(`CDocument.Set_SectionProps` leaves alone what is undefined), `put_PrLineSpacing(Asc.linerule_Auto, multiple)` as
well as `IncreaseIndent` / `DecreaseIndent`.

What the section and paragraph at the cursor have comes from `asc_onSectionProps` (`CDocument.UpdateInterface`) and
`asc_onParaSpacingLine`; a preset counts as selected if every value matches to a tenth of a millimeter, the way
web-apps checks it.

## Headers, footers and page numbers

“Insert” opens the header or footer of the current page (`GoToHeader(page)`, `GoToFooter(page)` with
`getCurrentPage()`, like web-apps' `HeaderFooterTab.js`) and closes it when you are in it (`asc_CancelHdrFtrEditing`),
or removes it (`asc_RemoveHeader`, `asc_RemoveFooter`).

Page numbers go in with `put_PageNum(part, align)`, with the numbers of `c_pageNumPosition` from web-apps
(`DocumentHolder.js`: top 1, bottom 2; right 0, left 1, center 2), or with `put_PageNum(-1)` at the cursor;
`asc_AddPageCount` adds the total page count (`src/header-footer.ts`).

The menu is outside the frame, so going into the header or coming out of it gives the keys back to the engine. Whether
the cursor is in a header or footer comes from `asc_onFocusObject` (a `Header` element).

<a id="table-of-contents-notes-breaks-and-text-boxes"></a>

## Table of contents, footnotes, breaks and text boxes

“Insert” inserts what the “References” tab and the toolbar of web-apps offer (`src/word-insert.ts`,
after `documenteditor/mobile` `controller/add/AddTableContents.jsx`, `controller/add/AddOther.jsx`,
`controller/add/AddShape.jsx`):

- **Table of contents**: `asc_GetTableOfContentsPr()` for the one the document has, or a new `Asc.CTableOfContentsPr`,
  set to headings 1 to 9 (`put_OutlineRange(1, 9)`), linked entries, page numbers right-aligned after dots
  (`c_oAscTabLeader.Dot`), then `asc_AddTableOfContents(null, props)`; if there already is one, that one is changed
  instead of adding a second.

  “Update table of contents” is `asc_UpdateTableOfContents(false)` (entries and page numbers); without a table of
  contents the editor says so, instead of letting the engine report `ComplexFieldNoTOC`.
- **Footnotes and endnotes**: `asc_AddFootnote()` and `asc_AddEndnote()` put the mark at the cursor and
  the cursor into the note. Ctrl+Alt+F is the engine's own shortcut (`InsertFootnoteNow`).
- **Breaks**: `put_AddPageBreak()` (Ctrl+Enter), `put_AddColumnBreak()` and
  `add_SectionBreak(c_oAscSectionBreakType.NextPage | Continuous)`, which starts a section with its own
  page setup.
- **Text box**: `AddShapeOnCurrentPage("textRect")` draws a rectangle that holds text in the middle
  of the page on display (`GraphicObjects.addShapeOnPage`), selected, so that the next keys
  go into it. It is saved as `wps:txbx`.

The menu is outside the frame, so after each of these steps the keys go back to the
engine, as with header and footer: what you type next lands in the note, in the text box or on
the page.

## Links

“Link…” (Ctrl+K, the toolbar, the context menu) works like the link dialog of web-apps (`controller/Links.js`,
`view/HyperlinkSettingsDialog.js`): if `can_AddHyperlink()` returns the selected text, a new link goes in with
`add_Hyperlink`; otherwise the cursor is in a link, whose `Asc.CHyperlinkProperty` from `getSelectedElements()` is
changed or removed with `change_Hyperlink` and `remove_Hyperlink` (`src/links.ts`).

An address without a scheme gets `http://` (an email address `mailto:`), and unchanged text is passed as null so that
the linked text keeps its formatting. The dialog refuses an address no browser can open, such as `https://`; the one a
link already has stays as it is. Ctrl+K reaches the app as `asc_onDialogAddHyperlink`
([Keyboard shortcuts](engine-interface.md#keyboard-shortcuts)).

Ctrl+click on a link sends `asc_onHyperlinkClick`; the app opens http, https and mailto addresses in a new tab. It
leaves out invalid ones: `window.open` would throw, and the [engine would count as failed](engine-interface.md#when-the-engine-fails).

## Highlight and format painter

“Highlight” highlights the selection in one of the first colors of web-apps' palette or removes the highlighting:
`SetMarkerFormat(true, isColor, r, g, b)` (`CDocument.SetParagraphHighlight`), then `SetMarkerFormat(false)`, so that
the mouse does not stay a highlighter as in web-apps, where it does until Escape.

The color at the cursor is read from `get_TextProps().get_TextPr().get_HighLight()` when `asc_onTextHighLight`
arrives, as web-apps' `onApiHighlightColor` does, because the event itself reports “none” (-1) as black.

“Paint format” is `SetPaintFormat(1)`; the engine applies the copied formatting to the next selection made with the
mouse, and reports the brush as off (`asc_onPaintFormatChanged`), but not as on; so the button keeps this state itself
(`src/marking.ts`).

## Tracked changes

`src/review.ts`, after web-apps' review (`common/main` `controller/ReviewChanges.js`,
`common/mobile` `controller/collaboration/Review.jsx`). The “Review” menu turns tracking
on and off, goes through the changes, accepts or rejects them and chooses how they are shown;
a balloon next to the change at the cursor says who made it and when, with Accept and Reject.

| Command | Call in the engine (word/api.js) |
|---|---|
| track changes | `asc_SetLocalTrackRevisions(null)`, `asc_SetGlobalTrackRevisions(on)`: for the document, saved as `w:trackRevisions` in `settings.xml`, like “for everyone” in web-apps; state from `asc_onOnTrackRevisionsChange(local, global)` (local `null`: the document's setting applies) |
| accept, reject at the cursor | `asc_AcceptChangesBySelection(true)`, `asc_RejectChangesBySelection(true)`: the change at the cursor or in the selection, then on to the next |
| previous, next | `asc_GetPrevRevisionsChange()`, `asc_GetNextRevisionsChange()` |
| all | `asc_AcceptAllChanges()`, `asc_RejectAllChanges()` |
| display | `asc_SetDisplayModeInReview(c_oAscDisplayModeInReview.Edit \| Final \| Original)`; there is no event, so the editor remembers the choice |

The changes at the cursor come with `asc_onShowRevisionsChange(changes, isShow)`, each a `CRevisionsChange`
(`word/Editor/RevisionsChange.js`): `get_UserName`, `get_DateTime`, `get_Type` (`c_oAscRevisionsChangeType`: text or
paragraph added or removed, formatting), `get_Value` (the text or a list of text and drawings) and `get_X`/`get_Y`
relative to the view element (`#editor_sdk`).

As in web-apps the balloon only appears for the cursor (`isShow`), not for a selection, and only while changes are
being tracked. The author is the name the relay gives the session (see [Collaboration](https://schreibzeug.app/collaboration.html)).

<a id="spell-checking"></a>

## Spell check

`src/spelling.ts`. Without the address of a spell check service the engine checks in a worker of its own
(`common/apiBase.js` `_coSpellCheckInit` → `CSpellchecker`, `common/spell/spell.js`: Hunspell as
WebAssembly) and loads `<lang>/<lang>.aff` and `.dic` from `engine/dist/dictionaries`, which
`engine/scripts/prepare.ts` fills from the release package with the languages from `engine.json`
(`de_DE`, `de_AT`, `de_CH`, `en_US`, `en_GB`) and their licenses.

- **Bundled languages only.** The engine checks every language it lists (`AscCommon.spellcheckGetLanguages`); a
  language without its dictionary marks every word, and that is why the check used to be switched off.

  Before the editor starts, the list is cut down to the dictionaries we ship (`limitSpellLanguages`); text in other
  languages stays unmarked.
- **A dedicated worker of the frame.**

  From the editor's frame the shared worker (`SharedWorker`, named `onlyoffice-spellchecker`) never answered in
  Chromium, while a dedicated worker did; spell.js does without the shared one for WebKit's WKWebView anyway, so the
  frame hides `SharedWorker` before the editor starts (`useDedicatedSpellWorker`).
- **Started, however fast it loads.** The worker (`common/spell/spell/spell.js`) sets `Module.onRuntimeInitialized`
  only when the page's “init” message arrives.

  If the browser has the WebAssembly in its cache, it is ready before that, the callback never comes, and the build's
  assertions abort the module (“Attempt to set `Module.onRuntimeInitialized` after it has already been processed”): no
  spell check in this document.

  `engine/scripts/prepare.ts` (`patchSpellWorker`) makes the worker call `self.onEngineInit()` right away when
  `Module.calledRun` is set; it aborts with an error if an engine update changes this line.
- **On or off** with `asc_setSpellCheck(on)` as soon as the document is ready, and via “Review → Spell check”; the
  choice stays saved in this browser (`apps/web` `settings/spell-check.ts`, the way web-apps saves
  “settings-spellcheck”).

  If you may only view, you get no underlines.
- **Suggestions.** If the cursor is in a misspelled word, `asc_onFocusObject` lists a
  `c_oAscTypeSelectElement.SpellCheck` element (`asc_CSpellCheckProperty`: `get_Word`, `get_Checked` false,
  `get_Variants`).

  The context menu offers the first five variants (`asc_replaceMisspelledWord(variant, element)`), “Ignore” and
  “Ignore all” (`asc_ignoreMisspelledWord(element, all)`), like that of web-apps (`documenteditor/main`
  `DocumentHolderExt.js` spellProps). The same calls work in the presentation editor.

The format fidelity images and the screenshots are made with spell check switched off, so that a
dictionary update does not change them.

## Find and replace

`src/search.ts` fills a `CSearchSettings` in the engine's frame (`common/api/searchSettings.js`: text,
match case, whole words) and calls `asc_findText(settings, isNext)`,
`asc_replaceText(settings, replacement, isReplaceAll)` and `asc_endFindText()`, the way web-apps does
(`documenteditor/main` `controller/Search.js`). The engine answers with
`asc_onSetSearchCurrent(current, total)` and, after “Replace all”, with `asc_onReplaceAll(total,
replaced)`; both end up in `state.search`. If nothing matches, it sends nothing, so the command reports
that itself.

The search bar searches 300 ms after the last change to the search (typing or an option). Enter and the
arrows search at once instead, and “Replace” and “Replace all” first run a search that is still waiting:
“Replace” replaces the selected match, and the spreadsheet replaces only what the last search found
(`cell/view/WorksheetView.js` `replaceCellText`).

The engine does not handle Ctrl+F and Ctrl+H (web-apps opens a panel of its own for them); a
keydown listener in the frame (`document.ts` `onKey` with `shortcutOf`, exposed as `onShortcut`) and one in the app's window open
the search bar instead of the browser's search. If you may only view, you can search but not
replace.

A PDF can be searched too, but not replaced in: `pdf/api.js` has `asc_findText` and `asc_endFindText` and no
`asc_replaceText`. The first search starts at the page in view. If every match is on a page before it, the engine
counts them without selecting one; `createPdfFindCommands` then goes on from the first one.

The matches are marked only after `asc_selectSearchingResults(true)`, as in the spreadsheet. Text in form fields and
notes is not found (`pdf/src/pdfSearch.js` `Search`), and a scan has no text until it is recognized. While the engine
still reads the text of a long PDF, the bar says “No matches” until it is done; closing the bar before then drops the
search.

On a rotated page the match can stay out of view, because the engine scrolls as if the page were upright
(`pdf/src/viewer.js` `ToSearchResult`).

## PDF and printing

This build of x2t does not turn a document into a PDF by itself; it writes a PDF from the engine's
drawing commands, the way the Document Server does for printing. `exportPdf` (`src/document.ts`)
gives the converter three things, the way CryptPad does it (`www/common/outer/x2t.js`
`x2tConvertDataInternal`):

- the document in the engine's binary format (`asc_nativeGetFile()`) as `input.bin`;
- every page as drawing commands, as `pdf.bin` next to it:
  `WordControl.m_oDrawingDocument .ToRendererPart(true, true)`, what `word/api.js` `_downloadAs` sends for a PDF for
  printing; x2t reads this file under this name (`X2tConverter/src/lib/pdf_image.h` `doct_bin2pdf`, CryptPad's patch).

  They name a picture as the document does (`media/image1.png`), and x2t finds it there.

  For a blob URL, which every picture of an opened file has ([Images](engine-images.md#images)) and in the
  [demo](https://schreibzeug.app/development.html#the-demo) an inserted one too, the engine would write the URL itself: the picture became a
  black area, and at one used as a bullet the PDF broke off.

  So `namePicturesInCommands` (`src/print.ts`) gives it the name first. An SVG crashes x2t, so under its name lies the
  picture beside it, or an empty one if there is none ([Images](engine-images.md#images)).

  If x2t still stops although every picture loaded, at a damaged one for instance, the pages are drawn once more
  without these names, so the PDF comes with black areas; if that fails too, the first error is told;
- the fonts loaded for the document, in `m_sFontDir`: the font files the engine loaded (`AscCommon.g_font_loader`,
  status 0), fetched again from its font folder (the browser has them in its cache) and with the obfuscation of their
  first 32 bytes undone, the way the engine does when loading (`common/Drawings/Externals.js`, `guidOdttf`);
  `src/print.ts`.

  The font for special characters (`ASCW3`) is built into the engine (`checkAllFonts` there), which never asks the
  server for it. So it comes from the engine's memory (`AscFonts.getFontStream`): the browser does not have it in its
  cache, and after an update the server no longer has it under the old address.

  x2t drops the characters of a font it lacks without a word. So if one the engine opened to measure or draw
  (`asc_marker` in `AscFonts.g_fonts_streams`) does not arrive, there is no PDF, and the message says what the server
  answered (for `index.html` instead of a font, only that the editor failed); the next try asks for all of them again.
  The engine also loads fonts the document never uses, such as every style of a family; the PDF is made without those.

  For a [PDF made a PDF/A](pdf-editor.md#pdfa) every font counts, even if the PDF brings its own: another module draws
  its pages (`pdf/src/engine/drawingfile.js`) and does not mark what it opens, and pages nobody has looked at are not
  drawn yet.

The text editor reports a document as loaded after its first pages and lays out the rest bit by bit on a timer, also
everything behind a change, and then the page count in headers and footers (`word/Editor/Document.js`
`ContinueRecalculationLoop`, `private_RecalculateHdrFtrPageCountUpdate`). `ToRendererPart` draws only what is laid out.
So `layOut` (`src/word-layout.ts`) first takes the remaining steps itself, with room for the browser in between, and
fails after two minutes instead of giving a part of the document. It also waits while the engine loads the fonts for a
change of someone else (`isSaveFonts_Images`, `word/api.js` `pre_Save`): the change is in the document already, but not
laid out, so text would be missing, and a layout still running is paused (`RecalcInfo.Paused`). Spreadsheets and
presentations are drawn whole.

“Download as PDF/A” asks x2t for the same PDF as PDF/A-2 (`m_bIsPDFA` in the job;
`X2tConverter/src/cextracttools.h` → `PdfFile.cpp` `CreatePdf(isPDFA)`): XMP metadata with
`pdfaid:part` 2, an sRGB output intent, every font embedded. For a PDF itself see [PDFs](pdf-editor.md#pdfa).

“Print” prints this PDF via the browser's dialog (`apps/web/src/editor/pdf.ts`), in one of
two ways (`apps/web/src/editor/print-pages.ts`):

- Where the browser has its own PDF viewer (`navigator.pdfViewerEnabled`) and is not WebKit
  (Chrome, Edge, Firefox on a computer), the PDF goes into a hidden frame that prints as soon as
  it has loaded: sharp and with its text.
- Everywhere else pdf.js (loaded only then) draws every page at 300 dpi, the images go into the page, hidden on
  screen, and the page itself prints as soon as all are decoded; a print stylesheet shows only them, one per sheet at
  the size of the first page.

  Chrome on Android and the browsers built on it have no PDF viewer and pass a PDF in a frame on to the system, so no
  print dialog would come.

  Safari reports the frame as loaded before its viewer has drawn the pages; printing right after a reload then gives
  blank pages, and nothing tells when they are drawn. All browsers on iOS are WebKit.

  “Save as PDF” in the print dialog gives a PDF made of images there; “Download as PDF” returns the real one.

Ctrl+P is another key the engine leaves to its interface; it goes to the same place as Ctrl+F (`onShortcut`), as does
Ctrl+S, which saves through the app (the engine's own `asc_Save` only sends the changes and stores no file; see
[Saving](collaboration-saving.md#saving)) and does nothing in a file that is view-only or whose engine failed.

The document's images go along as `media/`, as described below.
