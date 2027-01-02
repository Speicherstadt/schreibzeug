<a id="collaboration-editing"></a>

# Editing together, inside the engine

For developers: what `editor-core` adds so the engine copes with several people.

<a id="names-over-the-cursors"></a>

## The names over the cursors

In a text document, each other person's name appears above their cursor, in their color
(`packages/editor-core/src/cursor-labels.ts`, `apps/web/src/editor/cursor-labels.tsx`). The engine draws the foreign
cursor itself, as a thin line, and asks its UI for the label: `asc_onShowForeignCursorLabel` brings the person's
connection, the top of the cursor relative to the engine's view (`#id_main_view`) and the color,
`asc_onHideForeignCursorLabel` takes it away (`common/CollaborativeEditingBase.js`).

`editor-core` reads the name from the participant list the relay sends (`common/docscoapi.js` `getParticipantName`);
if it is missing, it says “Guest”. The web app draws the label over the frame, the way web-apps does
(`documenteditor/main` `controller/DocumentHolderExt.js` `onShowForeignCursorLabel`).

On its own, the engine shows the label only after changes from that person have arrived, or while the mouse is over
the cursor, and takes it away again after 1.5 seconds (`FOREIGN_CURSOR_LABEL_HIDETIME`). A cursor that only moves gets
none (`word/Editor/Document.js` `Update_ForeignCursor`).

On a phone there is no mouse, and it is the name that tells the foreign cursor from your own. So in a shared session
`editor-core` has the engine call its own `Show_ForeignCursorLabel` after every `Update_ForeignCursorPosition` and
sets the wait to the longest `setTimeout` accepts. The label stays until the person leaves (`Remove_ForeignCursorXY`).

Presentations have no name labels: the presentation engine keeps no position for a
label (its `Update_ForeignCursorPosition` does not call `Add_ForeignCursorXY`), and it shows a
foreign text cursor only while you are in a text box yourself
(`common/Drawings/CommonController.js` `drawingsUpdateForeignCursor`).

## Who is in the file

The header shows everyone else who has the file open (`apps/web/src/editor/participants.tsx`), from `participants` in
the store (`packages/editor-core/src/participants.ts`). The engine keeps the participants of `auth` and `connectState`
and passes them on with `asc_onAuthParticipantsChanged` and `asc_onParticipantsChanged` (`common/apiBase.js`,
`common/docscoapi.js`), for every editor.

- There is one entry per account (`asc_getIdOriginal`), without one's own. It is a viewer if none of its connections
  may edit.
- The color is the one the engine draws the cursor in: `getUserColorById` (`common/editorscommon.js`) with the
  account's ID, dark.
- The name is the account's, as over the cursor. The relay sends this list to everyone in the session, viewers
  included. It has no field for the email address.
- An editor that is late hears nothing about who comes or goes until it answers
  ([Waiting for the first editor](collaboration-protocol.md#waiting-for-the-first-editor)).
- Once the connection is lost, the session has ended or the engine has failed, the engine keeps its last list and
  does not learn who leaves. So the header shows nobody (`documentStatusOf` in `apps/web/src/editor/save-status.tsx`)
  until the next `auth` brings a new list.

## Comments

The engine sends a comment whole, answers included, as it was before a change and after it, and puts the new state in.
So of two answers written at the same moment one was lost, and undoing an answer took the later ones of others with
it.

`src/comment-changes.ts` (`packages/editor-core`) applies only the difference between the two states to the comment as
it is now, in all four editors, for changes of others as well as for undo. It recognises an answer by its ID in a PDF,
elsewhere by person and text.

A change of others goes below the own ones not sent yet, so everyone ends up with the order of the relay. The time
does not decide, because clocks differ; only a spreadsheet shows the answers sorted by time once it is opened again.

Two more things got in the way. In the text, presentation and PDF editors the engine drops someone else's change to a
comment while an own one is not sent yet (`common/CollaborativeEditingBase.js` `private_AddOverallChange`). And in
text documents, spreadsheets and presentations it refuses or takes back, without a word, a change to a comment whose
lock someone else holds.

Both are off for answers and resolving; deleting asks for the lock except in a spreadsheet. One refusal stays: in a
presentation an answer is lost while someone else deletes its slide (`slide/Editor/Format/Presentation.js`
`Document_Is_SelectionLocked`). Whoever deletes a comment also takes an answer with it that someone writes at the same
moment.

The first comment on a shape or highlight in a PDF is the shape's own text, so there is room for one only. The engine
sends text, person and time as changes of their own (`pdf/src/document.js` `AddComment`), and of two written at the
same moment one was lost.

`src/pdf-comments.ts` adds it as one change like an answer, and in `src/pdf-comment-changes.ts` the later one at the
relay becomes an answer to the earlier one, also on a text box. Whoever undoes or deletes the earlier one without
having seen the later one takes only their own away: the later one moves up, with the answers after it.

An undo never takes the later one.

The first comment on a note with an empty text, or on a shape that has answers but no text, goes the same way, but
there the later one does not move up: when the earlier one is undone, it stays as an answer below the empty text.
Deleting the note takes both. When someone deletes the answers of such a shape while the first comment is written, the
comment stays, and undoing it then leaves no empty card.

Adding and deleting a comment on a slide needs the same care. The presentation engine sends only the place in the
slide's list, and the others remove whatever stands there now (`common/Drawings/DrawingsChanges.js`
`private_RemoveInArrayLoad`): when two people deleted different comments at the same moment, a third one was gone from
the file.

`src/list-changes.ts` removes the comment that is meant, also for undo, and puts a change of others below the own ones
not sent yet.

The slides themselves are such a list, and moving one means taking it out and putting it in. When two people moved the
same slide at the same moment, the engine left out one of the removals and put the slide in twice; so did undo after
one person had moved a slide and another had deleted it.

With `src/list-changes.ts` a slide that is there already changes its place instead: it ends up where the last move at
the relay put it. Undoing a deletion leaves a slide that is back already where it is.

If someone deletes a slide while someone else moves it, the later one counts too; a slide that comes back this way has
lost its comments, also in the file, until the deletion is undone.

In a PDF the engine also sends whether a note is resolved a second time on its own, so an answer could reopen it for
some; `src/pdf-notes.ts` leaves that out.

While the engine takes in changes of others, it refuses every edit, a comment's too, and says nothing. In the text,
presentation and PDF editors an answer, resolving and deleting therefore wait as long as it holds its global lock
(`src/comment-wait.ts`).

It also holds it while it waits for the relay, while the connection is lost, and in a text document in “Final”,
“Original” and the preview of a mail merge: there the answer appears only afterwards, and whoever closes the document
before loses it.

The command waits, not the call to the engine: the call carries the whole comment and would take away an answer that
came in meanwhile. A spreadsheet refuses no change to a comment then, but while an undo waits for the relay the
commands wait too: afterwards the engine sends only the undo and clears its history
(`cell/model/CollaborativeEditing.js` `sendChanges`).

A new comment does not wait for that, except [in a text document](#commenting-on-text-together) that several people have open:
when the engine refuses it, the panel says so and keeps the text.

A cell holds one comment, but two people can comment on the same empty cell at the same moment. The first to send
keeps the comment, and the text of the second becomes an answer to it (`src/comment-same-cell.ts`).

The second does that alone: a foreign comment on a cell whose own one is not sent yet came first, because everyone
takes in the others' changes before sending ([One saves at a time](collaboration-protocol.md#one-saves-at-a-time)). It happens before the
engine sends, unless the others' changes need a font not loaded yet: then the others see two for a moment.

A comment that is moved or sorted onto the cell at that moment is treated the same way. In merged cells two comments
can still meet, if one person merges them while the other comments.

<a id="commenting-together"></a>

### Commenting on text together

A new comment on text in a text document waits for the paragraph when several people have it open. For its marks the
engine splits the run at the word: it puts a copy of everything behind it into a new run and takes that out of the old
one (`word/Editor/Run.js` `Split2`), without waiting for the relay (`word/api.js` `asc_addComment`).

When two people commented in the same paragraph at the same moment, both copies went in, and the text was there twice.
So `src/comment-lock.ts` first asks for the lock and comments once the relay has granted it; after a refusal it asks
again as soon as the paragraph is free.

The relay gives the lock back with the change itself, so the second person splits what is split already. That takes
one round trip, for the second person a few more.

The comment also waits while the engine takes no input, as right after someone joins, and it comes after everything
typed before it. Meanwhile the panel's button is busy, and typing and clicks [wait](#typing-while-the-engine-is-busy),
or the comment would end up elsewhere.

After 10 seconds at most, also when the connection is lost, the panel says that the comment was not added and keeps
the text. It says so at once in a content control locked against editing, in “Final” and “Original” and in the preview
of a mail merge. Whoever types in the paragraph meanwhile waits as after someone else's Enter.

Someone working alone does not wait.

Undoing such a comment joined the run again: the engine put the text back into the old run and removed the new one,
with whatever others had written in it, and if they had commented there too, their copy stayed as well.

So `src/comment-undo.ts` leaves the run split if someone else has changed it since and takes back only the comment and
its marks. What the person had typed into that run before the comment can then no longer be undone.

In a spreadsheet and a presentation a new comment does not wait for the relay's lock, nor does deleting one anywhere.
For a new one the engine asks for one on its own new ID, which nobody else can hold: without an answer the text was
lost, and with a late one a second try made a second comment.

A deletion that waited came too late when the comment had become an answer meanwhile.

### Sheets together

Adding, renaming and deleting a sheet asks for a lock on the sheet. While someone else holds any such lock, the engine
gets none, not even for another sheet, so that two people cannot delete all sheets between them
(`cell/model/CollaborativeEditing.js` `getLockIntersection`; the relay keeps the same rule). A rename or deletion is
also refused while someone else is changing cells on that sheet.

After a refusal the engine does nothing and does not tell the caller; only a rename (`LockedWorksheetRename`) and a new
pivot table (`LockedCellPivot`) report it through `asc_onError`. The lock lasts until the other person's change is saved
and applied here. Someone who was alone keeps it even after saving and gives it back only once a second person has
joined (`cell/api.js` `_onSaveChanges`).

A new pivot table takes the same way, as it goes on a new sheet. With several people `asc_insertPivotNewWorksheet`
usually returns before the answer and so without the table.

So `src/sheet-lock.ts` watches the engine's own question (`lock`) and runs the command again every 100 ms until it is
granted. It checks the name and the sheet anew each time, because the other person's change may have arrived
meanwhile. A granted lock counts only once none of the locks named above is left here, or the command would act on
sheets that are out of date.

Nor does it count if the sheets have changed since the question. The engine settles on the sheet's place and name when
it asks, but while it is saving, the question goes out only afterwards (`common/docscoapi.js` `askLock`), and in between
it applies the others' changes. A rename then hit their new sheet, or two sheets got the same name.

For a pivot table the engine asks once more when it has the new sheet, for a lock on that sheet (`cell/api.js`
`_changePivotWithLockExt`). With several people `src/sheet-lock.ts` grants that itself, as nobody else knows the sheet
yet. While the engine was saving, this question also went out only afterwards; if someone else had locked a sheet by
then, an empty sheet stayed and nobody was told. Someone alone still asks the relay: it keeps that lock even after
saving (`cell/api.js` `_onSaveChanges`), and whoever joins has to hear of it.

It also waits while a font for someone else's change loads: the engine has changed its sheets by then, but reports them
only once the font is there (`cell/model/Workbook.js` `DeserializeHistory`), and an index would hit another sheet. And
it waits while a cell is open, or a new sheet would appear in the middle of typing. Only a rename goes past a cell the
engine refuses to close, such as one with a wrong formula. Adding or deleting changes the sheet shown, and the engine
would fail once that cell closes.

After 10 seconds at most it gives up. The interface says so, and the name stays in the dialog. An answer that arrives
after that, or after “Cancel”, changes nothing.

## Typing while the engine is busy

In a text document, presentation or spreadsheet the engine repeatedly takes no input for a moment and drops
what is typed then:

- **While it applies the others' changes**, until the fonts and images they need are loaded
  (`common/CollaborativeEditingBase.js` `Apply_Changes`, in a spreadsheet `cell/model/Workbook.js`
  `DeserializeHistory`, for fonts only; `common/text_input2.js` `onKeyDown`).

  That is a few milliseconds, but longer whenever someone picks a font not loaded yet or types a character that needs
  one.
- **While it loads a font for a character typed**, such as the first „ or € in a text document, 野 in a cell or the
  first 日 in a presentation (`common/text_input2.js` `checkTextInput`, `common/libfont/character.js` `loadFonts`).

  That happens to one person alone, too: each of these files is edited in a session.
- **While it waits for a lock from the relay**, for example after Enter or “Bold”
  (`word/Editor/CollaborativeEditing.js` `OnEnd_CheckLock`): it holds its global lock until the answer,
  even if others' changes arrive in between.
- **While undo waits for a save**, when the change to undo is already with the relay (`word/Editor/Document.js`
  `Document_Undo`, `forceSaveUndoRequest`).

  If someone else is saving, it waits for the [save lock](collaboration-protocol.md#one-saves-at-a-time) first: usually a moment, but up to a
  minute if their engine hangs.

  If the others' changes need fonts or images, it waits for those too
  ([Undo with several people](#undo-with-several-people)).
- **While the paragraph belongs to someone else**, for example because they have just pressed Enter there or
  made it bold. The lock lasts until their save has reached the others
  (`common/editorscommon.js` `CLock.Check`).

In a presentation, letters and Backspace get through while a lock or undo is awaited
(`slide/Editor/Format/Presentation.js` `EnterText`); Enter and “Bold” do not. The lock there covers the whole text
box; while it belongs to someone else, formatting such as “Bold” and pasting are dropped, Enter and cutting get
through.

A spreadsheet takes input while it waits for a lock or undo.

A font that fails to load three times would block the engine for good: it reports `LoadingFontError` and goes on
waiting. `packages/editor-core/src/engine-errors.ts` gives the font up until the file is opened again and lets the
engine draw with Liberation Sans, its Arial, instead.

A character missing there too shows as a box, and in a PDF made meanwhile it can be missing. The document keeps the
text and the font's name. A file that needs a font to open still does not open while that font is missing.

Once the file is open, a font request on which nothing at all arrives for eight seconds counts as failed too
(`packages/editor-core/src/silent-fonts.ts`), because the engine sets no limit. It is aborted, so no late answer
changes the text, and the engine asks again up to twice.

A font that arrives slowly goes on loading, and so do the ones queued behind it.

`packages/editor-core/src/held-input.ts` holds the input back at the engine's hidden input and hands it over
afterwards in the same order: keys as keys, text as text. The browser still decides which text a key writes, so
keyboard layouts, input methods and on-screen keyboards keep working.

Whatever would move the selection waits its turn as well, or the text would end up at another place or replace what is
selected: clicks and taps (`held-presses.ts`), a search, and commands such as “Select all”, “Next change” or “Edit
header” (`held-commands.ts`).

A swipe and a right click are ignored meanwhile, and commands that edit, such as “Bold” in the toolbar, do nothing:
the engine refuses them. Only answering, resolving and deleting a comment [wait](#comments). If the person has gone on
to another field, the focus stays there.

Until it is in the document, what waits counts as not saved (`core-state.ts` `held`): the status line says so, and
closing the tab asks first.

In someone else's paragraph, keys that change the text wait, and so do the shortcuts for common formatting such as
bold, alignment and font size (`locked-text.ts`); in a presentation only those shortcuts wait. The same goes for all
headers and footers while someone else edits one of them, and for a text box.

Until something waits, the person can still move the cursor, select, copy, save and undo; after that, these take their
turn. Enter at the end of that paragraph goes through, as the engine needs no lock there, except in headers, footers
and text boxes; a line or page break needs one and waits.

Backspace at the start of a paragraph and Delete at its end wait for the neighbour, too.

The engine does not tell when the paragraph is free again, so this is checked every 40 ms. The lock usually lasts well
under a second, and about 4 seconds with a second of delay each way. If the other person's connection breaks without
anyone noticing, it can last for minutes.

So after 10 seconds the editor lets text into the paragraph in this copy. If the other person's change still arrives
later, the engine applies it as usual.

Until then the paragraph takes only what stays inside it: Backspace at its start and Delete at its end do nothing, and
text does not replace a selection but is added; otherwise the copies could differ once the other person's change is
there.

Keys that need the relay's lock, such as Enter in the middle of the paragraph, are left out as well, without asking
the relay: it may already have the lock back while the other person's change has not been applied here, and the
paragraph would be split twice.

If two people ask for the same paragraph at once, only the first gets it, and the other's engine takes the key back.
The key is then pressed again as soon as the paragraph is free, before anything typed after it, at most ten times;
then only that key is left out.

So that the refusal takes back nothing else, the engine neither saves nor applies others' changes while a change still
waits for its lock (`relay-lock.ts`).

What is kept this way gets into the document, but where it ends up depends on the engine: if the other person split
the paragraph meanwhile, the text can land in the front part.

With track changes on, the engine can lose it instead, in both copies: that happened with text added right after an
earlier tracked line break behind the split. If they deleted the paragraph, text that went in after the 10 seconds is
deleted with it.

Text typed while a picture or a whole text box is selected is left out after the 10 seconds.

In a spreadsheet the engine does not refuse commands while it loads a font. A jump through the name box, switching
sheets, adding, renaming or deleting one, the search, undo and redo, sorting, the key for the context menu, and
inserting or deleting rows and columns wait the same way (`afterHeldInput`); other commands, such as “Bold”, do not.

A click into the name box works at once, and one into the formula bar unless something still waits for the cell.
Before a click into the sheet that waited, the sheet is scrolled back to where the person clicked (`held-view.ts`).

In the formula bar the browser writes the text itself, and the engine takes all of it once the font is there. Only the
key that ends the entry waits there, with everything typed after it, which after Enter or Tab goes into the next cell
(`held-formula-bar.ts`).

A text document holds the global lock in “Final”, “Original” and the preview of a mail merge, too, without asking the
relay, until the person leaves them; no input is held there.

When the connection is lost or the engine only shows the document, as [after a failure](collaboration-saving.md#when-an-engine-fails) or a
[refused save](collaboration-protocol.md#one-saves-at-a-time), what waited is dropped and is not in the copy to download either.

One exception: if the connection is lost while a cell is open, text that only waited for its font, up to the first key
such as Enter or click, still goes into that cell.

Cutting and pasting are dropped while something waits, and in someone else's paragraph of a text document, as the
engine does: both depend on the clipboard at the moment of the key, and handed over later they could bring its old
content into the document. Copying takes its turn; if the browser refuses it by then, nothing is copied.

<a id="joining-paragraphs"></a>

### Joining and deleting paragraphs

In a text document Backspace and Delete ask for no lock during fast co-editing (`word/Editor/Document.js` `OnKeyDown`,
`DontLockInFastMode`), not even when they take a paragraph out of the document. If one person deleted a paragraph
while another joined it with the next one, both paragraphs were gone: the next one's text had moved into the deleted
one.

If the document had no others, it was empty inside, and that engine threw at every step.

So `packages/editor-core/src/paragraph-locks.ts` has them ask as Enter does where they join or remove paragraphs: at
the edge of a paragraph, or with a selection that covers several paragraphs or starts or ends with one. One person
gets the paragraphs, and the other's engine takes the key back.

It is refused as well if the other person's change has arrived but is not applied yet, although the relay has the lock
back by then. Of several paragraphs the relay grants the free ones even when someone else holds another; after a
refusal the editor gives those back within about a second, otherwise they would stay locked for everyone.

The key then comes again as Enter does, but only if it would still hit the same: after the paragraph is deleted,
Delete does not join two others. A selection across two paragraphs reaches to the end once they are joined, so the key
is left out, and the selection is dropped before anything typed after it goes in.

Typing over a selection of several paragraphs still asks for no lock, and presentations are not covered.

### Undo with several people

With several people, the engine takes back an already sent change only with its next save
(`_onSaveCallbackInner` in `word/api.js`, `slide/api.js`, `cell/api.js`). It first takes in the others'
changes, and if those need something loaded, its `Undo` comes too early:

- In a text, a presentation and a PDF the engine stays locked until fonts and images are there
  (`common/CollaborativeEditingBase.js` `OnStart_Load_Objects`). `Undo` returns without a word, the save never
  ends, and the engine sends nothing any more.
- A spreadsheet has just stopped recording changes, until the fonts are there or a save sends
  (`cell/model/Workbook.js` `DeserializeHistory`). It takes the value back in its own copy only, and the
  others never hear of it.

`packages/editor-core/src/blocked-undo.ts` ends that save and asks for the undo again as soon as it can work:

- Where the engine is locked, it ends the save as the engine does during a long action, and asks again the
  moment the lock is free, before any held input goes in: otherwise the undo would hit the newer text.
- A spreadsheet ends it by sending, as every other save does, and so records again at once. Otherwise the
  others would never hear of what the person does meanwhile with buttons and menus.
- If the others have left meanwhile, it also starts the next save, because an engine that is alone saves only
  its own changes and would never get to the undo.

A spreadsheet accepts input while the undo waits, but then sends only the undo and drops the rest (`cell/api.js`
`_onSaveChanges`). If the person who undid has changed something else by then, that is sent instead and the undo is
dropped, without a message: what they wanted to take back stays for everyone.

The next undo takes back the newer change, the one after it that one. If the others have left by then, neither can be
undone any more, because the engine then no longer uses the shared history (`cell/view/WorkbookView.js` `undo`).

After taking back, the engine restores the selection. If table cells or text in them were selected that are gone now,
as after inserting a column in a text or on a slide, it can throw: `SetContentSelection` (`word/Editor/Table.js`)
takes the column's number for a row's, and the table may have fewer rows.

It then keeps the request, and the next save takes back one more change. So `editor-core` drops a selection that
reaches into a table before every such undo and clears the request even after an error. Whoever formats cells and
undoes it has to select them again.

One gap is left: if the table is inside a content control and the selection starts outside the table, the error still
comes, and the person who undid sees the removed column until the table changes; no text is lost.

If the cursor ends up in a cell that a vertically merged one covers, it moves to the visible one, or nobody would see
what is typed next.

With several people, "Undo" takes back only the person's own changes: the engine keeps everyone's changes in one shared
history and remembers where in it its own ones are (`common/collaborativeHistory.js` `OwnRanges`). But if someone
undoes alone what the engine has already sent, it does not keep up with the [cut log](collaboration-saving.md#undo-after-a-save):

- With the next save it shortens the history but not the places of its own changes. When someone else joined and
  typed, their text took those places, and the next undo deleted it for everyone.
- When someone joins before that save (`common/apiBase.js` `_unlockDocument`), it shortens neither, and the next undo
  took back once more what was already undone.

So `packages/editor-core/src/own-changes.ts` shortens both to the length of the log first.

In a PDF with an open field the engine writes to a history of its own and looked there for what is left to undo when
someone joins. The cut came only with the next save, too late for the other person's copy.
`packages/editor-core/src/pdf-history.ts` has it look in the document's history.

In a spreadsheet the engine also cut the log a second time after someone joined, down to where the person had started
alone (`cell/model/History.js` `RemovePointsByDeleteIndex` keeps `SavedIndex`). Whoever came next opened the file
without it. `own-changes.ts` clears that index, as a text document does itself.

An undone step stays in the shared history, and its counterpart is added behind it. The engine rewrites what others have
inserted or deleted since then as if the step had never happened, and means to skip both for the steps before it. In a
spreadsheet two things went wrong there, and `undo-again.ts` corrects them:

- It creates the counterpart anew and loses the mark to skip it, so a row that was inserted and removed again still moved
  the cells of earlier steps, and their old values landed next to them.
- It rewrote the rows and columns of others with a wrong sign and their height instead of the step's. Even the content
  of one deleted row could come back over the next one.

If someone has deleted cells of a step, or moved cells that lie only partly in its rows, nothing of it is undone, and what
had been rewritten until then is put back. The engine looked for a cell among several deleted rows only in the first one.
