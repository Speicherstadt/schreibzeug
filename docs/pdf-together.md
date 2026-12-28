---
title: "PDF editing together"
description: >-
  How several people fill in and annotate one PDF in Schreibzeug, and how the editor keeps typed input through changes
  of others.
---

# PDFs edited together, inside { #pdf-together }

For developers. The relay is described under [The relay protocol](collaboration-protocol.md).

## Together { #together }

Several people edit a PDF at the same time, like an Office file: the PDF view opens in the file's editing session
([Collaboration](collaboration.md)), the PDF editor sends its changes through the relay and plays in those of the
others (pdf/src/CollaborativeEditing.js), and every save writes everyone's changes into the PDF the session started
with.

Notes, markups, form values and page operations of one person appear for the others.

Filling in a form does not wait for the relay (`src/pdf-form-together.ts`). The PDF editor would fetch the field's
lock for every key in a field that was clicked, when a field is left and for every click on a box, and drop keys and
clicks until the answer (`pdf/src/document.js` `Document_Is_SelectionLocked`, `private_CheckActionLock`).

It does not use the exception the engine has for fast mode (`word/Editor/CollaborativeEditing.js` `OnEnd_CheckLock`),
so `editor-core` passes it on, also for a text box on the page that is open or being opened. Nothing typed is shared
before the field is left.

What is entered in a field someone else holds, for example because they are removing its page, is still refused, at
the latest when the field is left.

When two people fill in the same field at the same moment, everyone ends up with the value that reached the relay
last.

The engine alone would often show each of them the other's value for good: before it sends, it applies what others
have sent, and it protects the own value that is not sent yet only while no other field is open, and never among
options.

Only one person sends at a time ([Collaboration](collaboration-protocol.md#one-saves-at-a-time)), so the own value comes after
all of that in the relay's log, and `editor-core` sets it again, unless it has been undone before it was sent. In a
field that person is typing into again, that is only the value Escape brings back; what they have typed stays
(`src/pdf-typed.ts`, below).

- Leaving a text field unchanged sends nothing, as the engine does for a combo box. Otherwise everyone would see
  the old text while the file has the new value.
- Of a group of options only the last one chosen stays checked. If someone clears the group last, none is.
- If the options' values are numbers, such as a rating from 1 to 3, the engine would take the value for a position
  in the list, and the others would mostly see no option checked; `editor-core` compares the values first.

What someone undid is forgotten before the changes of the others are played in (`forgetUndoneSteps` in
`packages/editor-core/src/pdf-history.ts`). The engine would take the undone steps for unsent ones of its own and
leave out changes of the same kind (`common/CollaborativeEditingBase.js` `private_CollectOwnChanges`,
`private_AddOverallChange`): a PDF someone else appended arrived without its content, and the next save dropped its
pages.

Redo loses nothing by it: right after playing the changes in, the engine clears its history anyway (`Send_Changes`).

The same would happen to unsent steps when two people append a PDF at the same moment, so they take turns
(`packages/editor-core/src/pdf-append.ts`). The engine has a lock for it (`locks.merge` in pdf/src/document.js), but
asks for it only when pages are pasted, and only afterwards: if the relay refuses, it takes the pages back without a
word.

Schreibzeug asks first, and while someone else holds the lock or their pages are not played in yet, it asks again
every 40 ms. On a fast connection that takes well under a second; after two seconds a notice says that the PDF still
waits.

If the relay does not answer within ten seconds, the engine would refuse the lock itself from then on
(`common/docscoapi.js` `askLock`), so Schreibzeug clears that question before it asks again (`askForMergeLock`). The
engine gives the lock back with its next save, the relay when the connection of its holder breaks.

Without a connection the PDF waits until it is back; if the engine is not let back in
([Losing the connection](collaboration-saving.md#losing-the-connection)), a notice says that it was not appended. If the
connection breaks between the answer and the save, both can still hold unsent pages, and then a save again has only
the pages of whoever saves.

Undoing an appended PDF while others edit takes out its pages, and the PDF behind them only if it is the last one
appended (`packages/editor-core/src/pdf-undo-append.ts`). The engine always takes out the last one, whoever appended
it (pdf/src/history/documentChanges.js, `Undo` of `CChangesPDFDocumentEndMergePages`): the other person's page stayed
on the screen, but was missing in the saved file.

So undo asks for the same lock first. If it is refused, if someone appended a PDF later, if the engine gave two files
the same name (`private_GetNextMergeName`), or if someone else deleted one of the pages, only the pages go. Their
content then stays in the saved file, unseen, as after deleting a page.

Pages can also be removed, added, moved, turned and appended while a form field or text box is open
(`leaveFieldBefore` in `packages/editor-core/src/pdf-history.ts`). The engine puts the step into the history of the
open field, which nobody else gets (`pdf/src/document.js` `StartAction`): the others and the file kept the old pages.

Now the field is left first, and what was typed is a step of its own. With other people in the PDF, steps sent
together are undone together, so undo right after it takes back both. The same goes for putting in a signature and for
applying redactions.

Whoever types on a page someone else moves keeps the text, but the engine leaves the field once the page is out of
view.

A page keeps its locks when the step that added it is undone while others edit (`keepPageLocks` in
`packages/editor-core/src/pdf-page-locks.ts`). The engine sets them to null then (pdf/src/history/documentChanges.js
`CChangesPDFDocumentPageLocks`), and if someone else had removed the page and brought it back, or moved it, drawing it
failed for everyone (pdf/src/viewer.js `IsDeleteLock`).

If someone moved the added page or brought it back before, undoing does not take it out: it stays for everyone,
without the notes and form fields that came with it.

Whoever is still typing into a field keeps their text when someone else fills it in (`src/pdf-typed.ts`). The engine
alone would replace the whole text, while the cursor and the field's history still belong to the old one: the text was
damaged, or the editor failed.

When the person leaves the field, what they typed counts for everyone; nothing tells them that it replaces the other
value. Escape, undoing everything typed and undoing after leaving the field show the other value instead.

In a field that is open but holds nothing typed, the other value shows up at once, but only after the engine has put
the cursor back: a cursor behind the end of a shorter value would make the editor fail too. The same goes for an
option someone else chooses.

If the combo box takes a choice over at once, the engine would also close the field being typed into here, even
another one, and the others would never get what was typed; `editor-core` keeps it open. It does the same when someone
removes a page.

If the field is on that page, what was typed is taken over as when the field is left: when the page comes back,
everyone and the file have it.

Right after the removal is played in, `editor-core` first releases the locks that came free with it, or the engine
would take the value back, and it sets the text on removed pages too, on each that has the field, which the engine
skips (`pdf/src/document.js` `GetAllWidgets`).

When someone appends a PDF, the engine sets every empty field to its value again, for the others too; that does not
replace what is being typed either. A word the input method has not confirmed yet counts as typed. When everything in
the field is selected, it stays so, and the next key replaces the other value too.

A list box holds nothing typed and shows the other choice at once. The same goes for a text box on the page
(`src/pdf-typed-text-box.ts`): what is being typed stays when someone else changes or deletes it, and counts when the
text box is left.

If it is gone by then, the text is back in it as soon as someone undoes the deletion.

A text box has its text in the file three times: formatted (`RC`), drawn (`AP`) and plain (`Contents`). Schreibzeug
shows the first two; other programs read `Contents`, for example for a list of comments.

When the engine plays in, undoes or redoes a change of `Contents`, it puts the text of a text box or a line with a
caption on the change instead of the annotation (`pdf/src/history/annotsChanges.js` `CChangesPDFAnnotContents`): a
save by someone else dropped it, and after an undo it was still there. `src/pdf-text-box.ts` sets it on the
annotation.

It also separates the paragraphs with a carriage return (ISO 32000-1, 12.5.6.2), where the engine joins them without
anything (`pdf/src/annotations/freeText.js` `Blur`).
