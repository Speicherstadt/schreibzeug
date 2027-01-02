<a id="collaboration-saving"></a>

# Saving, lost connections and restarts

For developers: how a session keeps changes safe until a version holds them.

## Losing the connection

The channel reconnects on its own, with a growing pause of up to five seconds, 20 times in a row (`RECONNECT_ATTEMPTS`
in `packages/editor-core/src/collab.ts`). The pauses add up to some 90 seconds, and the attempts themselves come on
top: an update of the server may take that long.

Then it gives up, or at once if the relay closed the socket for good (4401, 4403, 4404), and the document has to be
reopened. Someone whose sign-in ended during the break is refused before there is a socket to close, so their editor
tries to the end. Opening a file gives up after three retries.

If the connection drops before the engine has its `unSaveLock`, it sends the same changes again once it is back
(`reSave` 2, `common/docscoapi.js` `_onServerClose`), without knowing whether they arrived; of a save in several
parts, only the part without an answer, then the rest.

The relay knows: when the engine asks for the save lock, it names the length of the log it last heard of
(`syncChangesIndex`).

If the log was longer when it came back, an answer was lost, and if the changes are also that person's newest in the
log, the relay only acknowledges them (`apps/server/src/collab/resend.ts`); otherwise the others would get them twice.
The same text alone proves nothing: pressing Delete twice before two equal letters gives two equal changes.

With a `deleteIndex`, it is enough that the changes are in the log at exactly that place. The acknowledgement names
that place only if nothing came after the changes; otherwise the engine would count on from there, and its next save
would cut the others' changes.

An engine that names the whole log, with its own change at the end, has had its answer. This comes before the check
for a save too late, because what others saved since is behind these changes.

Only if parts are still missing and someone else has saved, the engine has to reopen the document: the others apply
all parts with the last one.

While the connection is gone, the engine starts its `Disconnect` action and accepts no edits (`common/apiBase.js`
`CoAuthoringApi.onDisconnect`); the editor's status line says “Reconnecting…” until the action ends, or
“Server restarting…” if the server [announced it](#stopping-the-server). The PDF editor
leaves an open form field or text box then and would drop what was typed there, so the editor takes it over just
before (`document.ts` `leavesInputWhenLost`).

A spreadsheet cell stays open and is taken over once the connection is gone for good. Either way the editor answers
the engine's requests for locks itself (`packages/editor-core/src/lost-locks.ts`): without an answer, the engine would
take its last change back after ten seconds (`common/docscoapi.js` `askLock`).

The engine comes back with its old session ID.

The relay restores the session if it issued that ID or the file's previous session, which ended with everything saved
at the version the new session opens, and the client was there up to its last change (a session that started fresh
because the previous one waited an hour with nobody in it lacks the changes the engine's copy may have, so the engine
has to reopen the document), if nobody else has changed the document in the meantime (the last change by someone else
is the one the client saw last, `lastOtherSaveTime`) and the blocks the engine still holds pass the same check as with
a `getLock`: a text lock that someone else has taken in the meantime stays theirs, and a spreadsheet or slide block
that the editor's rule refuses ends the restore (“Restore error. Locks not checked.”, DocsCoServer.js `auth` with
`getLock(…, true)`).

Otherwise it answers with error 4004, and the document has to be reopened.

The same goes for a copy that may still hold someone else's change that has been taken back since (`struck.ts`), also
in the next session: only those who left after the last change to the log, an undo included, have the copy the next
one goes on from (`restart.ts` `endedOf`). If the log ended up empty, the next session also inherits what was cut, for
a viewer whose line was dead by then without the relay knowing; otherwise it starts at a newer version, and their channel
closes before the engine can come back (below).

The `auth` that lets the engine back in names all locks, but the engine only adds what it reads there
(`common/docscoapi.js` `_onGetLock`). A lock freed during the break would stay until the page is reloaded, so the
stand-in for the socket sends the engine a `releaseLock` for it right after (`packages/editor-core/src/freed-locks.ts`).

If the relay has started a new session at a different version, or the channel has given up, the channel closes and
tells the engine that the reconnection failed. If the engine is still loading, the app opens the new version by itself
(`use-session-file.ts`), as nothing is lost yet; after giving up, the engine is told once it listens.

At the same version the session can be another one too, told by its key, if the old one ran out unsaved. The relay sends
the engine away then, but the channel stays: while nobody has changed anything there, the relay takes the editor's copy.
What is saved in that session holds none of its changes, so the editor does not count it (`session-progress.ts` `isOther`);
otherwise it would no longer warn that they are only in this tab.

Otherwise, and whenever the relay sends an engine away with `drop`, the engine stays in view mode for good
(`common/apiBase.js` `setViewModeDisconnect`).

Its editor saves what is left once, right away. If that fails, the person can save by hand; once it is stored, nothing
more is saved. If the new version came while the editor was connected, the app opens it as soon as nothing is left
([Versions from outside](#versions-from-outside)).

The relay refuses the save with 409 if it knows the copy to be old ([Saving](#saving)): mostly because someone else
stored the newest version or has gone on in a new session, or because it lacks a change of the others or still holds
one that was undone before the previous session ended.

Once nothing is left to save, the status line says that the page has to be reloaded, and the line under the header
that editing (for a viewer: the connection) has ended; until then the status line shows the unsaved changes.

If the save fails, the line under the header says why, and to download a copy before reloading: what the relay has not
taken is only in this tab.

After 4004 or a `drop`, the engine signs off with `close` and may leave its socket open; the relay sends it no more
changes, because its editor would count them as part of its copy when it saves (`forOutsider`,
[Undo after a save](#undo-after-a-save)). That editor also keeps the length of the log its copy holds
(`session-progress.ts` `sentAway`).

A session that takes over the IDs of the previous one also starts its user index after their indexes, so whoever joins
fresh never gets an index a restored engine is still using (sdkjs builds its object IDs from it,
`common/editorscommon.js` `CIdCounter`).

For every session ID it issues, the relay notes the account and the user index it came with. Only that account may
come back with the ID, and it gets that index back; the index the engine announces is ignored, and only a fresh `auth`
advances the session's next index.

The engine prefixes every object it creates with its index (`common/editorscommon.js` `CIdCounter`), so two people
with one index would create objects with the same IDs.

After taking in someone else's changes, a spreadsheet reports a save without changes of its own (`unLockDocument` with
`isSave`) and sends nothing more until the `unSaveLock` arrives. If the connection breaks in between, the engine does
not ask again: it repeats only a save with changes (`common/docscoapi.js` `_onServerClose`).

The relay cannot tell whether its answer arrived, so the stand-in for the socket
(`packages/editor-core/src/frame-socket.ts`) remembers that one is missing and gives it to the engine itself, right
after the `auth` that lets it back in. The two kinds of save never wait at the same time, so this answer cannot end a
save the engine is about to repeat.

## When an engine fails

After an error it did not catch, an engine leaves the session on its own
([The editing engine](engine-interface.md#when-the-engine-fails)): it takes no more changes from the others and sends none,
while its WebSocket stays open.

What it throws while it handles a message from the relay counts too: the socket belongs to the app's window, so
`frame-socket.ts` reports the error in the engine's own frame. Otherwise the engine would not notice, and “Save” would
write its broken copy.

The engine signs off with `close`, so the relay no longer counts the person as taking part: their locks are free
again, and they get no more changes from the others. That editor saves nothing any more, not even the rest that one
the relay sent away still saves ([Losing the connection](#losing-the-connection)): its copy may be broken.

The others go on and save as usual. What the relay already had is in the log, so it is there again after “Reload”, and
the editor opened then saves it.

If the person leaves instead and nobody who may edit is in the session, nobody saves it: once the last viewer has left
too, the log waits an hour ([Saving](#saving)), in the desktop app only as long as the app runs. What had not reached
the relay is only in the copy the person can download.

## Saving

The session lives in the server's memory, and its log in the database as well
([Restarting the server](#restarting-the-server)).

It ends when the last person leaves, once a saved version holds its whole log; until then it stays, so that someone
whose connection dropped before their editor saved can restore it, and whoever opens the file next opens the session's
version, plays the log and saves it.

A save by the session itself that arrived after its editor's connection had dropped belongs to the session. Any other
version ends it ([Versions from outside](#versions-from-outside)).

The file route announces a save before it stores anything (`saves.ts` `begin`), and the last person to leave ends the
session only if a saved version holds the whole log and no save is running: one that arrives later is the newest
version and can contain less.

A session whose log a late save completed stays until the next person or a restore. A server restart keeps the
session; an hour with nobody in it does not. That is why the editor saves on its own.

A session with nobody in it waits an hour (`IDLE_SESSION_MS` in `hub.ts`); then it ends, and changes no saved version
holds are gone, from memory and from the database. A client that lost its connection gives up long before. The log has
an upper limit too (`src/collab/limits.ts`): 100,000 changes or 64 MiB.

A change beyond that is not accepted; the relay sends the engine `drop` (sdkjs `c_oCloseCode.drop`), which disconnects
for good and stays in view mode, with download still possible.

The server accepts WebSocket messages up to 8 MiB (`maxPayloadLength` in `main.ts`) and closes the socket on a larger
one; the engine splits its changes into messages of about 1.5 MiB (`common/docscoapi.js` `websocketMaxPayloadSize`).

All sessions share one process, so the relay counts how long the messages of each account take
(`src/collab/turns.ts`). An account may use one second at once and a quarter of the time in the long run; beyond that
its messages wait, in order across all its connections, and those of others go first. Nothing is refused for it.

If more than 64 MiB of one account's messages are waiting, the relay closes the connection. An engine does not get
there: it sends the next part of a save only after the answer to the last.

Saving works as without collaboration: the editor converts its copy to .docx and saves it as a new version. All copies
normally have the same content, so one person's save saves everyone's changes.

The saving editor sends the header `x-schreibzeug-session-save: b:n:key` with the upload: its copy comes from the
session that started at version `b` with that key, and holds the first `n` changes of its log. A second header,
`x-schreibzeug-session-cuts`, says how often the log had been cut ([Undo after a save](#undo-after-a-save)).

The file route tells the relay (`saves.ts` `stored`), even if the editor's connection has dropped in the meantime.

- Beside it, `x-schreibzeug-session-member` names the ID the relay gave the editor when it last joined (`auth`).

  It tells whether the editor still takes part, and a copy from before [a restart](#restarting-the-server) from one
  whose editor has come back; a refused reconnection gives no new ID.
- The key is random for each session, so two sessions at the same version (one from before an hour idle, one after)
  are told apart.

  A session an editor can restore into, at the version the previous one stored, keeps that one's key and its number of
  cuts.
- Only a save from the open session itself marks its changes as saved; a version saved without
  the header, or from another session, is from outside.
- A save whose copy is known to be old is rejected with 409 before it stores anything, since as
  the newest version it would lose changes:
    - one from a session at another version than the file's currently open one, or from a session that
      ended with its log saved, or, if the relay knows who stored the newest version, one whose session
      started before that version came from another session or from outside, or one that holds fewer changes than that
      version of its own session, which ended with others unsaved;
    - one from a session with its log saved that still waits for its editors
      [after a restart](#restarting-the-server); if its log was saved at the restart already, also
      later, from any editor that has not joined since;
    - one from an editor that no longer takes part and whose copy lacks a change; once nobody who may edit is in the
      session, only if a saved version holds that change: the session waits with the others, and if nobody comes back,
      the copy is all that stays.

  After a server restart the relay knows the open and the ended sessions from the database (an ended
  one if it ended at most an hour before). Otherwise a save from a session it no longer knows is
  stored: the editor's copy may be the only one of its changes.
- A copy whose session ran out after an hour unsaved can also come while the next one, at the same version, is open. If
  nobody has changed anything in that one, it goes on from the copy. If someone has, the copy is stored too, as it may be
  the only one of its changes, but the next save of the open session replaces it; once someone has saved there, it is
  refused.
- One copy counts although its session has ended: that of the editor that stored the newest version,
  under any ID it had in that session and with the same account; another tab of the same person does not count
  (`src/collab/last-saver.ts`). If the connection breaks before the engine has sent the last keys, the session ends
  with its log saved, and only the copy in the tab holds the rest. As it follows that editor's own version, it takes
  nothing away from anyone.

  It is still refused while someone else who may edit has the file open or is just opening it, while the person has
  it open in another tab (one still loading opens the new version instead), or while a later session holds unsaved
  changes: the next save there would replace it. So is a copy that still holds a change undone since. After a
  restart of the server the relay no longer knows who stored the newest version and refuses it too. The desktop app's own
  relay also refuses it once the session has ended with its log saved, as there are no older versions to go back to
  (`hub.ts` `keepsVersions`). After a session that ran out unsaved it takes further saves of the copy it took first.

  Once the session has ended, only the editor that stored the newest version can follow it. So of two copies with
  unsent changes the second never replaces the first.

  The next session starts at the version stored this way, and whoever has the one before open gets it.
- An editor loaded before sessions had a key sends `b:n`; the relay knows its session by the
  version alone.

Versions are numbered as they are saved, so the index of the newest is what is saved, even if it is lower than that of
an earlier one (a slower save that began before a faster one).

The relay sends `{"type":"schreibzeug:saved","index":n,…}` with it to everyone (and to everyone who joins later), so
every editor knows whether the session is ahead of the saved file.

Each editor counts the log from the relay's messages (`packages/editor-core/src/session-progress.ts`): `authChanges`
carries the whole log, `saveChanges` and `unSaveLock` the length of the log after the newest change. The engine's own
“modified” flag does not help here: in fast co-editing it drops as soon as the relay has a change.

“Not saved yet” and the warning before closing the tab therefore mean: the engine has changes it has not sent, or the
log is ahead of the saved version.

An image someone inserts is first stored on the server (`POST /api/files/:id/media`); the change carries only its
name. An engine that comes across a name it has no URL for asks the relay, the way it would ask the Document Server
(`common/CollaborativeEditingBase.js` `SendImagesUrlsFromChanges`:
`{"type":"rpc","data":{"type":"pathurls","data":["media/<name>"]}}`, answered in DocsCoServer.js `startRPC` with
storage URLs).

The relay answers with the file's image route, `/api/files/<id>/media/<name>` (`mediaAnswers` in
`src/collab/media-rpc.ts`), so every copy, including one that joins later and plays the log, can show the image and
write it into the file it saves.

When the log is ahead, the author of the newest change saves three seconds later, everyone else after fifteen, in case
that person has left. Every new change restarts the wait.

While a text field of a PDF form or a text box on a PDF page is open for typing, that person's editor waits until it
is left, because saving ends the typing and the keys after it would be lost ([PDF](https://schreibzeug.app/pdf.html)); the others save as usual.
A cell open for typing in a spreadsheet is another case ([below](#saving-with-an-open-cell)).

A save requested while one is running follows it. Every save is a version, so a session leaves several versions
behind.

Before it takes the copy, a save lets the engine send what the relay does not have yet
(`packages/editor-core/src/send-pending.ts`, with `asc_Save(true)` like the engine's own autosave) and waits for the
`unSaveLock`.

While someone edits alone, the engine on its own sends only one to two seconds after the last key; a version saved
before that would hold changes the log does not count yet, and the same content would be saved again right after. A
PDF field being typed into is taken over first, as saving does anyway.

The save does not wait if the connection is lost, if the session is over for this editor
([Losing the connection](#losing-the-connection)), or while a cell is open, which sending would close.

If the engine cannot send right now (`_saveCheck`: a slide show is running, say, or a shape is being dragged in a
spreadsheet), it waits only for changes of others, as described below.

Making the copy of a PDF ends typing into a field. So a save also makes one before it sends, and keeps
that one, with what it held then, if someone is typing into a field again afterwards
(`copyAfterSending`).

What others change meanwhile is in the log before the engine has applied it. So the save also waits until it has
(`_haveOtherChanges`), and then names in `x-schreibzeug-session-save` only the changes its copy surely holds
(`heldIndex` in `session-progress.ts`); with a cell open for typing that can be fewer than the log has.

Then the log stays ahead, and someone saves again. All of this takes two seconds at most. If the relay does not answer
by then, it saves anyway and goes on saving, but slowly, after fifteen seconds: until the relay answers, the engine
does not always tell whether something new came after the copy.

While the engine loads a font it sends nothing, so a copy made then holds changes the log does not count. If the font
arrives during the upload, the text that waited for it is in the document but not in that copy.

The engine's undo history tells: if its last step is no longer the one the copy had, or holds more (a paste starts its
step before the font loads and fills it afterwards), the document stays “not saved yet” (`document.ts` `savedMarks`)
and is saved again on its own.

<a id="versions-from-outside"></a>

### Versions from outside

A digitally signed PDF, one with recognized text, a restored version, an MCP edit and a save over the API hold
something the session's document does not have. The next save from the session would replace it, so the session ends
with such a version, and the next one starts at it (`saves.ts` `replaced`, for both servers through `admission.ts`).

- **Made from the session's document** (signed, text recognized): the save carries the session's headers and
  `x-schreibzeug-session-replaces: 1`. It is refused with 409 `changed_since` if the log holds a change the file lacks,
  saved or not, or the file still holds one that was undone. Without a connection it goes through if nobody has changed
  anything since. Unlike for a save, it does not matter that the copy may be the only one of its changes: it can still be
  saved itself.
- **The last copy of an engine the relay sent away** (`use-document-save.ts` `storeLast`), for example because the log
  is full, is saved the same way if the document still counts as changed: it may hold what the relay no longer took, and
  the next save of the others would replace it without a word. If the copy lacks a change, the editor saves it like any
  other. While someone else edits, that is refused too, and the line under the header says to download a copy. If whoever
  made that change left before it was saved, or its session has expired and another one goes on, it is stored as a
  version, and the line says that the others may go on without it.
- **Everything else** is refused with 409 `not_all_saved` while the log is ahead of the newest version and someone who
  may edit takes part, or their editor is still loading the file (`loading.ts`, for at most 75 s): they save within seconds. If that editor hangs, whoever opens the file gets the log and can save it
  instead. If nobody is left who could, it wins over the waiting changes.

While such a version is being written, the relay takes no other save of the file; on the server nothing comes in
between, the desktop app waits for the disk.

The relay then sends everyone the new session (`schreibzeug:session`, after `schreibzeug:saved` for what the file
holds). The engine is told that its session is over, its editor saves what is left, and if nothing is, the page opens
the new version and says so (`use-session-file.ts` `replacedBy`, `use-reopen.ts`). It waits while a dialog is open, a
slide show runs, someone types into a field such as the file name, or a comment is begun beside the document, as all of
these would be gone. The same goes for whoever stored the version: what they typed while it was signed or uploaded is
not in it, so their document stays open too (`use-document-save.ts` `replaceUnlessFailed`). What had not reached the
relay is refused, stays in the tab, and the line under the header says to download a copy.

An old copy from before stays out, also after the session has ended; after a server restart as long as the relay knows
the ended session.

A file another program writes into the desktop app's folder is not noticed.

### Leaving the document

Once its editor has left, the server may refuse a copy that is still waiting: its session may have ended, or the copy
may lack a change. And what no copy holds yet, such as the last words typed, would be gone.

So every way out within the app first saves what is open and then leads where the person last wanted to go
(`apps/web/src/editor/use-leave-after-save.ts`, for every editor, text files included): the buttons, the browser's
back and forward, an older version, a page Kontext asks for. The router's history asks before each of them.

With nothing of one's own unsaved it goes at once and makes no version: what only others changed stays in the log, and
they save it.

- The status says “Speichert …” meanwhile. Pasted pictures still on their way are waited for first, also if the
  paste began during the save.
- A dialog (`leave-dialog.tsx`) asks whether to stay or to leave without saving only if the save fails, takes longer
  than ten seconds, or is not possible: after [an engine failure](#when-an-engine-fails), once the engine is
  disconnected for good, also because the person may no longer edit or open the file, or when a text file has been
  [saved by someone else](https://schreibzeug.app/text.html#saving).

  If a slow save arrives while the dialog is open, the person leaves without answering.
- The way to the sign-in page is always free: without a session nothing could be saved.
- Closing the tab cannot wait for a save; there the browser asks (`save-status.tsx`). The desktop app can: it has the
  editor save first ([The desktop app, inside](desktop-internals.md#closing-windows)).
- If the relay has not answered within the two seconds a save waits for it (above), the version holds text the relay
  does not have.

  If its author leaves then, the next save of someone else, whose copy never got that text, becomes the latest version
  without it. It is then only in the older version (#545).

### Saving with an open cell

What is typed into a cell is not in the document until the cell is left, and as long as it is open the
engine sends nothing, applies nothing of the others and calls the document modified
(`cell/api.js` `_autoSaveInner`, `asc_isDocumentModified`). So the editor decides itself
(`packages/editor-core/src/cell-saving.ts`):

- **Saving on its own** leaves the cell alone and saves what is in the document once. After that only a new change
  counts (`isChanged`: the engine's undo history), so an open cell does not make a version every few seconds.

  If a change of the others is still to be applied, it waits, because its copy would lack it.
- **Saving by hand**, or downloading the file, takes the text along.

  For the copy it is put into that one cell, as the engine does to check a value against the cell's data validation
  (`setValueForValidation`), the formulas that depend on it are calculated, and right after the copy both are put
  back.

  Nothing of this goes into the undo history, to the others or to the screen, and the cell stays open. The others get
  the text once the cell is left.
- A copy goes without the text if the cell cannot take it yet: a formula just begun, a value its data validation
  refuses, the head of a formatted table (its text also names the column), a cell of an array formula, or an input
  method that is still composing.

  The same goes for text that changes how many neighbouring cells a formula with several results fills, such as
  `=SEQUENCE(A1)`: the engine does not reliably make such a range large again
  (`packages/editor-core/src/cell-arrays.ts`).
- If the text is dropped (Esc) after such a copy, the next save follows on its own (`isLeft`), also when the answer to
  the first one was lost and nobody knows whether it arrived.

Text in an open cell that no copy has counts as unsaved (`typing` in `core-state.ts`): the status says so, and
the browser asks before the tab closes. A cell that is only open does not.

### Undo after a save

As long as someone edits alone, an undo makes the log shorter: the engine sends a `deleteIndex` and the relay cuts the
changes it had already taken (`word/Editor/CollaborativeEditing.js` `Send_Changes`, `cell/api.js` `_onSaveChanges`;
with several people the engine sends the reverse as new changes instead).

If the newest version holds one of the changes cut, it no longer matches the log, even an empty one. The relay then
counts nothing as saved and tells everyone right away, with the log's length and how often it was cut, as in every
`schreibzeug:saved` within the session:

`{"type":"schreibzeug:saved","index":-1,"length":n,"cuts":c}`

The session stays until a version holds what is left.

The length alone would not show this: typing right after the undo puts new changes into the same message, and the log
may be as long as before. For the same reason a save names the number of cuts its copy knew.

A copy made before a cut that arrives after it becomes the newest version but may hold what was undone, so its index
is -1 too, and the next save follows. `length` is there because the engine's messages do not always give it
(`unLockDocument`, an answer lost with the connection).

A connection outside the session, before its `auth` or refused, and an editor that is late
([Waiting for the first editor](collaboration-protocol.md#waiting-for-the-first-editor)) get nothing of what the others cause
but the index (`src/collab/saved-log.ts` `forOutsider`): their copy may lack changes the length
counts, and an engine still loading would keep a change that is undone before its `auth`
(`common/docscoapi.js` `_updateAuthChanges`).

`cuts` is in the database with the log, also for a session that has ended, so a save whose copy was made
before a restart and arrives after it is measured by the same count (when it gets 409 instead:
[Restarting the server](#restarting-the-server)). A session written down before migration 0012 starts at 0.

An editor loaded before the relay counted cuts sends no `cuts` and skips a message with -1: its saves
count by their length, and until it is reloaded, it may save again and again after an undo, or in a
spreadsheet not at all.

A copy can still hold changes the engine has not sent: the save could not wait for it ([Saving](#saving)), or someone
kept typing meanwhile. If they are undone before it sends them, the engine sends nothing and the relay never hears of
it, while the newest version still holds the text.

So a copy notes where the log stood if it was ahead of it (`unsentAt` in `session-progress.ts`); if the engine then
has nothing to send and the log has not moved, the document counts as changed and is saved again.

The same goes if the engine has sent the text meanwhile and then cuts it again: the log is back where the copy noted
it, only with one more cut. Both hold too if the answer to the save is lost: the server may have stored the copy
(`markMaybeSaved` in `document.ts`).

## Stopping the server

On SIGTERM or SIGINT, as with every update, the server lets the open editors save before it ends
(`apps/server/src/shutdown.ts`, the hub's part in `src/collab/closing.ts`):

1. The hub sends everyone `{"type":"schreibzeug:closing"}`. For the editors of a session it adds `saveAfter`, the
   milliseconds after which each saves what is still open then: 0 for the author of the newest change, two seconds more
   for each of the others. One save usually stores everyone's changes, so the others have nothing left to do. If the
   first save takes longer than that, the next editor saves too, and there are two versions with the same content.

   Each editor saves early once; whoever goes on typing saves at the usual pace after that. Viewers save nothing. While
   someone types in a PDF field, their editor waits, and an open cell stays open, as with every save on its own
   ([Saving](#saving)).
2. The server goes on taking requests as long as a save is running, or someone who may edit is in a session with changes
   no version holds, for five seconds at most.

   It does not know of text an engine has not sent yet, nor of an open field or cell. That stays in the tab and is
   sent and saved after the restart.
3. Then it takes no new requests and lets the running ones finish, such as the upload of a text file, until the five
   seconds are over but for at least two. Last it closes the sockets with code 1001 and the database, waiting at most a
   second for a backup that is reading it. Docker and Podman wait ten seconds before they kill it.

The sessions stay open in the database, also those with everything saved, so their editors can come back
([Restarting the server](#restarting-the-server)). What was not saved in time is in the log. A second signal changes
nothing.

An editor from before this message skips it, saves at its usual pace and says “Reconnecting…”.

The desktop app's local server ends the same way on a signal and when its stdin closes, but has no log in a database.
So before the app stops it, it has every open editor save
([The desktop app, inside](desktop-internals.md#closing-windows)).

## Restarting the server

The relay writes every change to a session's log into the database before it takes it, in one transaction per message
(`src/collab/journal.ts`; tables `collab_sessions`, `collab_session_ids` and `collab_changes`). DocsCoServer keeps its
log in a database as well (`DocsCoServer.js` `saveChanges`). A message is in the database whole or not at all, and
nobody gets a change the database lacks.

If the write fails (a full disk, say), the change is not taken: the engine gets `drop`, as with a full log, and keeps
its copy to download; the others go on.

On start, the hub loads the sessions that were open, as if everyone had left at that moment, and each waits up to an
hour for its editors (`IDLE_SESSION_MS`), also one whose log a saved version holds: if it ended at once, the next one
would start at the newer version, and the open editors would have to reopen the document.

Only one with everything saved whose starting version is gone ends at once: whoever opens the file would load that
version and get a 404 for as long as the session waits.

The server keeps the starting version of an open session when it [thins out](files-internals.md#versions), but earlier releases
did not, and it does not know of a session left out by the memory budget below. The hour starts anew with every
restart.

Until someone who may edit is in the session, it does not end when a viewer leaves, and once a saved version holds its
log, a save from it gets 409: the copy may lack a change, or hold text that was never sent.

After that it is a session like any other, and ends when the last person leaves with everything saved; unless its log
was empty, whoever comes back later has to reopen the document.

One exception stays: if a saved version held the log at the restart already, an editor that has not joined since gets
409 as long as the session is open, because the others' next save would overwrite what only its copy holds. So does an
editor from before editors sent their ID; it has to reload.

An engine whose channel has not given up yet comes back with its session ID and restores its session as in
[Losing the connection](#losing-the-connection); after that the hour is for a save by hand and for whoever opens the
file next.

Whoever opens the file gets the whole log in `authChanges`; apart from that 409, a save from the session counts as its
own, and one from a session at an older version gets 409.

Locks are not written down: a returning engine announces the blocks it still holds in its `auth`, and they pass the
same check as after a lost connection.

The start stays within a memory budget (`LOAD_BUDGET` in `src/collab/limits.ts`, four logs at their upper limit:
400,000 changes and 256 MiB, the bytes counted in UTF-8, never less than the log's limit counts): the hub loads the
sessions with unsaved changes first, the most recently changed ones before the others, skips one that no longer fits,
and leaves the rest in the database until their hour is up or someone opens the file; their editors cannot restore and
reopen the document, as before this log existed.

The log goes when its session ends. With everything saved, only the session IDs stay, so that editors can restore into
the next session; an ended session older than an hour is dropped on the next start.

The rows belong to the file and are deleted with it, overwritten rather than only freed (SQLite `secure_delete`);
stopping the server empties the WAL (`src/db/database.ts`). A [backup](https://schreibzeug.app/installation.html#backups) copies the database in
one transaction and so holds whole messages only.

Each message with changes costs a transaction. On the test machine that is about 0.2 ms for one change and 0.7 ms for
twenty, against 0.03 and 0.24 ms in memory only; typing sends about one message a second per person. Loading a full
log (100,000 changes, 57 MiB) at the start takes about 0.2 seconds.

The local server of the desktop app (`apps/local`) has no database and keeps its sessions in memory only.
