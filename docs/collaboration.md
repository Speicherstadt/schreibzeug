---
description: >-
  How several people edit one file at once: a relay in the server instead of a Document Server,
  its messages, comments, saving and lost connections.
---

# Collaboration { #collaboration }

Several people edit the same file at the same time. Each editor has its own engine; what
one person types reaches the others as engine changes, through a relay in the Schreibzeug server.
There is no Document Server: the relay speaks the part of its protocol that `sdkjs` needs,
the way CryptPad runs the same engine without one.

```
browser A: engine ──fake socket.io──▶ CollabChannel ──WebSocket /api/collab/:fileId──┐
                                                                                      ▼
browser B: engine ◀─fake socket.io─── CollabChannel ◀───────────────────── apps/server: hub ─▶ session
```

## Joining a session { #joining-a-session }

The relay needs a session, like the rest of the API, and checks every connection against the file;
the name the others see is that of the signed-in user ([Accounts](accounts.md)).

1. The editor page opens a WebSocket to `/api/collab/:fileId` (`joinSession` in
   `packages/editor-core/src/collab.ts`).
2. The server answers with a first message of its own,
   `{"type":"schreibzeug:session","baseVersion":n,"key":"…"}`: the file version the session
   started from and the session's key ([Saving](#saving)). The first person to open a file starts
   the session at the file's newest version; everyone after them gets the same version.
3. The page loads the bytes of this version (`GET /api/files/:id/content?version=n`), converts
   them and starts the engine in online mode. The engine then authenticates, gets all
   changes since the session started (`authChanges`) and plays them on top.

Everyone opens the same bytes and applies the same changes in the same order, so
all copies match, except in the rare cases under [One saves at a time](#one-saves-at-a-time). A PDF takes the same path, without the conversion: the engine opens
the PDF itself, and saving writes the changes into it ([PDFs](pdf.md#together)).

### Waiting for the first editor { #waiting-for-the-first-editor }

Whoever edits alone takes back an undo by cutting the log, and the engine sends that only up to two
seconds later ([Undo after a save](#undo-after-a-save)). Someone who got the log before that would
keep the undone change in their copy. So the second editor waits, as with DocsCoServer
(`DocsCoServer.js` `endAuth`, `checkEndAuthLock`): the relay answers their `auth` with `waitAuth`
and tells the first editor with `connectState` (`waitAuth: true`). That engine switches to
co-editing (`common/apiBase.js` `_unlockDocument`), cuts what it still has to take back, and says so
with `unlock` in `unLockDocument` or at the end of a `saveChanges`. Only then does everyone waiting
get the log (`src/collab/joining.ts`).

- Viewers do not wait: their engine follows a cut. Nor does anyone who joins two or more editors, unless
  the first one is still being waited for: then they wait along (with DocsCoServer they get the log at once).
- An engine answers as soon as it is not busy: usually within milliseconds, also in a hidden tab. On
  a slow device in the middle of typing in a large document it took up to 18 seconds. If the first
  editor leaves, or has not answered after 20 seconds (`JOIN_WAIT_MS`), the others get in. Each part of
  a save that comes in parts starts the 20 seconds again, as in DocsCoServer, but after 45 seconds in all
  (`JOIN_LIMIT_MS`) the others get in anyway: their editor gives up opening after 60.
- An editor that is late (a sleeping computer, say) stays in the session, but until it answers
  it gets none of the others' changes, only who was let in when the wait ended and how much is saved. Its engine would count its `deleteIndex` from the new end of the log, and
  nobody could tell what it takes back. The relay keeps nothing aside for it, only where in the log it
  is behind, so a silence of hours costs no memory beyond the log and its upper limit. With its
  answer it gets what it missed and goes on. It has to go, with `drop`, if the copies would differ
  afterwards: if it takes back what the others already have, or adds something of its own after changes
  its copy does not have yet. (After a reconnect, what it sends again and the log already holds is only
  acknowledged, [Losing the connection](#losing-the-connection): its engine switches after that answer.) Then
  it has to open the document again; what it had not sent is only in
  its own copy. The relay counts that copy as holding nothing of the log (`refuseSave`), because it may lack
  what the engine took back: its save gets 409 while others are editing or once a saved version holds
  any of the log.
- An editor that reconnects while others edit has to switch too, because it may have undone something
  just before the connection broke. If the others were in its `auth`, its engine would switch without
  saying what it takes back (`_onAuthParticipantsChanged`). So the `auth` names only itself and the
  viewers, and a `connectState` with everyone and `waitAuth: true` follows. Until it answers, whoever
  was waiting for its old connection waits for the new one (the 20 seconds start again, the 45 do not),
  and otherwise it counts as late. If it comes back as a viewer, nobody waits for it.
- When it switches, an engine that is not late can also take back something of its own that another editor already has,
  for example if both had lost the connection and it came back first. Then it has to open the document again
  ([One saves at a time](#one-saves-at-a-time)): whoever edits ignores a cut.
- The other way round, someone comes back while a save of the engine that was alone is still on its way and cuts the
  log. That save may bring new text, so it counts, and whoever holds what it cut has to open the document again
  (`src/collab/struck.ts` `holdersOf`).
- If several lose access at the same moment, those who wait go first (`waitingFirst`). Otherwise the
  first editor's leaving would let them in, and they would get the log.

Two gaps are left, both only when a connection breaks at the wrong moment. Nobody is told, and the copies differ:

- The first editor's answer is lost on its way. The engine has already forgotten what it was taking back
  (`word/Editor/History.js` `RemovePointsByDeleteIndex`) and, once it is back, answers without a `deleteIndex` (seen in a text document): the
  second editor gets the log with the undone change in it.
- Someone is away while the log is cut and comes back. Their copy is refused ([Losing the connection](#losing-the-connection)),
  unless the cut left a change from the same save as the undone ones: both have the same time, and their copy keeps
  the undone change. That also holds for viewers.

## The engine side { #the-engine-side }

`sdkjs` talks to the Document Server over socket.io (`common/docscoapi.js`). It takes the
socket.io client from `window.io` if that is a function (`common/editorscommon.js`
`getSocketIO`), so Schreibzeug puts a stand-in there before the engine starts
(`packages/editor-core/src/frame-socket.ts`). The stand-in passes messages as JSON text through the
channel and fires `connect`, `disconnect` and `message`, as socket.io would. Messages from the
relay are parsed with the frame's own `JSON`, because the engine checks values with
`instanceof`.

To leave offline mode, the document info gets a real URL instead of
`AscCommon.offlineMode`: a blob URL of the converted document. The engine sends it in its
open command, and the relay returns it in `documentOpen`, so each engine opens the copy
it converted itself.

When the document is displayed, the editor turns on fast co-editing, as
the web-apps editors do (`Collaboration.jsx` `onDocumentReady`):
`asc_SetFastCollaborative(true)`, no change marks
(`SetCollaborativeMarksShowType(None)`) and `asc_setAutoSaveGap(1)`, which makes the engine send its
changes about once a second. The document info carries the co-editing mode `fast`.
For someone who may only view the file, `asc_SetFastCollaborative(true)` also comes before the
document loads (`startViewing` in `packages/editor-core/src/document.ts`): on opening, a PDF viewer
plays in the changes made so far only if fast co-editing is already on (`pdf/api.js`
`_openDocumentEndCallback`).

## Messages { #messages }

The relay (`apps/server/src/collab/session.ts`) answers the messages `sdkjs` sends,
in the form `DocService/sources/DocsCoServer.js` uses:

| From the engine | The relay answers |
|---|---|
| (connection) | `license`: a valid license with editing rights. |
| `auth` | to the sender `authChanges` (the change log), `auth` (session ID, participants, locks, the user's index) and `documentOpen`; to the others `connectState`. A second editor may first get `waitAuth` ([Waiting for the first editor](#waiting-for-the-first-editor)). |
| `auth` with `sessionId` | a reconnection, see below. |
| `isSaveLock` | to the sender `saveLock: false` if it may send now, `true` if someone else is saving: the engine asks again on its own. See [One saves at a time](#one-saves-at-a-time). |
| `unSaveLock` | gives the save lock back; `unSaveLock` (-1) to the sender. |
| `saveChanges` | to the others `saveChanges` with the new changes; to the sender `releaseLock` with the locks the save gave back, then `unSaveLock` (or only `savePartChanges` for part of a longer save). DocsCoServer leaves out that `releaseLock`: a `getLock` answer crossing the save can name the sender's lock again, and the engine then refuses the sender's next Enter in that paragraph. A save too late gets error 4004 instead, and the others get nothing ([One saves at a time](#one-saves-at-a-time)); one sent again after a minute without an answer (`reSave` 1) is ignored, because the first one has arrived. `deleteIndex` cuts the log there first: the engine takes back changes it has already sent, after an undo, or sends them again after a reconnect. The others first get a `saveChanges` without changes and with the shorter length, because a viewer's engine takes back only after it has added the changes of a message (`common/docscoapi.js` `_updateChanges`). See [Undo after a save](#undo-after-a-save). |
| `getLock` | to everyone the locks on the blocks asked for, with their holders. DocsCoServer sends all locks each time; the engine only adds what it hears (`common/docscoapi.js` `_onGetLock`), and whoever joins gets them all with `auth`. The editor's rule decides (`src/collab/locks.ts`, ported from `_checkLockWord`, `_checkLockExcel`, `_checkLockPresentation`): text refuses nothing, but a block keeps its holder, and the engine of anyone else reads that as a refusal (`common/docscoapi.js` `_onGetLock`); spreadsheets refuse ranges that overlap someone else's on the same sheet, presentations the same slide or the same object. A refused engine hears so at once, see [Two people in one cell](#two-in-one-cell). A question that would need more than a million comparisons, or that would make the locks of a session larger than 16 MiB, is refused (`MAX_COMPARISONS`, `MAX_LOCK_BYTES`). |
| `unLockDocument` | cuts the log at `deleteIndex` (an undo not sent yet when someone else joins), but never someone else's changes ([One saves at a time](#one-saves-at-a-time)); with `releaseLocks` `releaseLock` to the sender and the others; with `isSave` `unSaveLock` (-1) to the sender, which waits for it before sending again. |
| `cursor` | the cursor to the others. |
| `close` | the person takes no further part, as after a disconnect; the socket stays open. |
| (the upload of a save, a cut of the log) | `schreibzeug:saved` with the index the newest saved version holds, to everyone; see [Saving](#saving). |
| (disconnect) | `connectState` to the others; the person's locks are released. |

The rule for locks follows the editor type that people who may edit name in `auth`; a viewer's does
not count, because naming another editor would loosen everyone's locks.

`auth` passes the locks for text documents as a map and for the other editors as a list, and
the `excelAdditionalInfo` of spreadsheets goes on to the others with their changes, as
DocsCoServer does. It says which rows and columns were inserted or deleted, and the relay moves the
others' range locks along (`src/collab/lock-shift.ts`, DocsCoServer `_recalcLockArray`). Otherwise it
would refuse the free cell a lock used to be on, and grant the one someone is typing in.

The relay's own messages, `schreibzeug:session` and `schreibzeug:saved`, have one schema for both
sides (`packages/files-api/src/collab.ts`). During an update an open editor and the relay can be of
different versions, so fields the editor does not know are fine, and it skips a `schreibzeug:…`
message that does not fit: the engine never sees it, and the connection and the session go on. A
skipped `schreibzeug:saved` leaves the last known index in place. Without a `schreibzeug:session`
that fits, the editor does not open the document or resume after a reconnect.

Anyone who may only view the file joins as a viewer: the hub sets `mode: "view"` in its
`auth` and ignores whatever would change the document, including the locks a viewer announces when
reconnecting ([Sharing](accounts.md#sharing)).

Access is checked when a connection opens, and again whenever it may have
changed: after a share was set or removed and after a file or folder was
moved, put in the trash or restored, the file routes have the hub check
every open connection (`hub.ts` `revalidate`, via `src/sockets.ts`). Anyone who has
lost the file, and an editor who may now only view it, is sent out, the way
DocsCoServer drops a connection whose rights have changed: the engine gets `drop`
with the sdkjs code `accessDeny` and stops reconnecting, the connection leaves the
session right away, and the socket closes with 4403.

The web app does not rely on the engine for this: whenever the socket closes or connects again, it asks for
the file anew (`apps/web/src/editor/use-session-file.ts`). Someone who may now only view it gets it opened
again as a viewer, with a short message why. Changes the relay already had are in it; what was typed in
the last moment, or a cell not yet confirmed, may be missing, and the message says so. Someone who may no
longer open it reads “No access” in the status line and why below it; the document stays on the screen
without anything to edit it with, because what was not saved exists only there. For the same reason a
document whose [engine has failed](#when-an-engine-fails) is only opened again with “Reload”, and while someone
is [leaving the document](#leaving-the-document), it is only opened again if they decide to stay.

A right that changed while the network was gone shows once the channel is connected again, for the relay then
lets an editor back in as a viewer without telling the engine. Once the channel has given up, after some 90
seconds ([Losing the connection](#losing-the-connection)), the change shows only on reloading the page. Any
other answer, such as a `401` after signing out elsewhere or a proxy's own `404` while the server restarts,
leaves the document as it is.

The job socket of the [MCP server](mcp.md#editing-in-the-open-tab) is checked the same way.

A connection also ends with the sign-in session it was opened with: on sign-out, a
revoked session, a password change that signs out the other devices, or when Kontext signs the
person out everywhere ([Accounts](accounts.md)), the engine gets `drop` with `sessionAbsolute`,
and the socket closes with 4401.

The hub (`hub.ts`) keeps one session per file in memory, writes its log to the database
([Restarting the server](#restarting-the-server)) and delivers the answers; `routes.ts`
does the WebSocket upgrade with Hono on Bun. Malformed messages close the socket with code
4400, an unknown file with 4404, lost access with 4403, an ended sign-in with 4401
(`src/collab/limits.ts` `SOCKET_CLOSE`).

### Two people in one cell { #two-in-one-cell }

A spreadsheet asks for a lock with a new key every time. DocsCoServer compares the ranges only if one of
the keys is already taken, so two people who start typing in the same cell at the same moment both
get it, and each keeps seeing their own value. The relay always compares, for spreadsheets and
presentations: the first one gets the cell, the second is refused. This is a deliberate difference
from DocsCoServer.

An engine looks for its own key in the answer. If the key is missing, it waits ten seconds
(`common/docscoapi.js` `_onGetLock`, `errorTimeOut`), and until then what was typed counts. So the relay sends the
refused engine its key under the name of the person who has the cell, and takes it back right away (`refusal`
in `src/collab/locks.ts`). The engine then closes the cell and drops the text.

If the person pressed Enter before the refusal arrived, the value is already in the sheet, but usually not
sent yet, and they may be typing in the next cell: in a spreadsheet the engine does not wait for the answer
(`Set_GlobalLock` does nothing there), and a refusal closes whichever cell is open. So
`packages/editor-core/src/refused-cell.ts` remembers which cell each question was about and which step
of the history holds its value. A refusal closes only that cell and takes only its value back, as the text engine does itself (`word/Editor/CollaborativeEditing.js`
`OnCallback_AskLock`); later values, the open cell and the selection stay. If no answer comes within ten
seconds, nobody has refused, and the value stays.

One gap is left: while an engine is saving, it asks for locks only afterwards (`common/docscoapi.js`
`askLock`). A value that is finished before the relay's yes to the save arrives goes out without a lock, and if
someone else types in the same cell at that moment, both can keep seeing different values. That takes typing a cell
faster than one round trip to the server.

An engine that comes back after a lost connection announces the cells it still holds. There the rule is
DocsCoServer's, which compares only if a key is already taken: nobody has to reopen the document
because someone else began in that cell meanwhile. Then both hold the cell, and if both leave it
at the same moment, each keeps seeing their own value.

## One saves at a time { #one-saves-at-a-time }

Before it sends changes, the engine asks for the save lock. When it gets it, it first takes in
the others' changes and then sends its own (`common/apiBase.js` `_onSaveCallback`). The relay
gives the lock to one person at a time, as DocsCoServer does (`isSaveLock`, `lockSave`), so every
change builds on all earlier ones. If two could send at once, both changes would build on the same
old text, each copy would apply them in a different order, and the paragraphs would end up in a
different order for each person.

The lock (`src/collab/save-lock.ts`) is free again

- after the last part of `saveChanges`, or when the save had nothing to send (`unLockDocument` with
  `isSave`) or was given up (`unSaveLock`);
- when its holder leaves, loses the connection, comes back or signs in again;
- when the relay refuses the save (a full log, a failed write to the database, a save too late);
- 60 seconds after it was given, or after the newest part of a save that is not finished
  (`SAVE_LOCK_MS`, DocsCoServer's `expire.saveLock`). The relay notices this when the next person asks, so an engine that hangs
  holds the others up for a minute at most;
- after a restart: it is not in the database.

A save too late is refused with error 4004, like a reconnection after someone else changed the
document ([Losing the connection](#losing-the-connection)): its engine has to reopen the document,
because its change builds on a text that is gone. That happens if someone else took over the lock
after the 60 seconds and is still saving or has saved, or if a connection broke while its engine was saving, the
changes never arrived, and the engine sends them again (`common/docscoapi.js` `_reSaveChanges`) after someone else has
saved. If they did arrive, the relay acknowledges them, whoever has saved since
([Losing the connection](#losing-the-connection)). An
undo counts too, although it brings no changes: its `deleteIndex` would cut what the others have saved.
An engine that has not switched yet, because it came back or did not answer in time, gets `drop` instead of
the error once someone else has saved, with the same result ([Waiting for the first editor](#waiting-for-the-first-editor)).
DocsCoServer drops such a save only while someone else holds the lock, and otherwise takes it.

The same goes for `unLockDocument`: when someone joins, an engine that was alone until then names the end of its own
changes as `deleteIndex`, even if it takes nothing back (`common/apiBase.js` `_unlockDocument`). A newcomer waits for
that, so they can have saved before it arrives only if the engine is late
([Waiting for the first editor](#waiting-for-the-first-editor)); nobody waits for someone who only reconnects. Either
way their change stays in the log. If the engine did take something back, it has to reopen the document: a late one
gets `drop`, any other gets error 4004.

The refused engine has received the others' changes but never applies them. Its editor counts them all the
same and saves what is left once ([Losing the connection](#losing-the-connection)), so the relay remembers how much of the log the copy
really holds (`refuseSave`): if it lacks a change, that save gets 409 while others are editing or once a
saved version holds the change, and otherwise the session keeps waiting with the changes the copy lacks. After a refused
`unLockDocument` the copy counts as holding nothing, as for a late engine. If the engine loses the connection and comes
back, it is refused again.

A few rare cases go unnoticed, as they did without the lock:

- An engine is back while nobody else is editing. Someone else comes back too and saves, but the first connection
  breaks again before the changes that engine sends again arrive: the next attempt is taken. If others were
  editing when it came back, it is refused.
- An engine is overtaken after the 60 seconds, still receives the other's change, and then loses the connection:
  after it is back, its old save is taken.
- A save in several parts stops before its last one, and someone else saves next. The engines apply the parts only
  with the last one (`common/docscoapi.js` `_onSaveChanges`), so that change does not build on the parts the
  log already holds. If the first engine goes on, it is refused.
- The relay has taken a save, but its answer is lost with the connection, and before the engine is back, the others
  store a version with these changes and all leave: the engine continues in a new session on that version and sends
  the changes again, and the document holds them twice.
- The connection breaks more than once, and someone else saves between two breaks, before the relay has heard which length the
  engine knows: the relay then cannot tell whether an answer is missing. Changes sent again may be in the log twice, or a new
  change with the same text as the one before counts as arrived.

Refused the lock, an engine asks again after about 40 ms (`common/apiBase.js` `_autoSave`), or after a second if it
is sending its changes again after a reconnect (`common/docscoapi.js` `_onAuth`), so the lock costs little on a
fast line. On a slow one its holder keeps it for one round trip, from the relay's yes to the changes, and the
others wait that much longer.

The lock orders what the relay gets, not what an engine has not sent yet. If two people start typing in
the same paragraph at the same moment, or add sheets to a spreadsheet, the engine applies the other's
change after its own unsent one, and the copies can still differ until the page is reloaded.

## The names over the cursors { #names-over-the-cursors }

In a text document, each other person's name appears above their cursor, in their color
(`packages/editor-core/src/cursor-labels.ts`, `apps/web/src/editor/cursor-labels.tsx`). The engine
draws the foreign cursor itself, as a thin line, and asks its UI for the label:
`asc_onShowForeignCursorLabel` brings the person's connection, the top of the cursor relative to
the engine's view (`#id_main_view`) and the color, `asc_onHideForeignCursorLabel` takes it away
(`common/CollaborativeEditingBase.js`). `editor-core` reads the name from the participant list the
relay sends (`common/docscoapi.js` `getParticipantName`); if it is missing, it says “Guest”. The web app
draws the label over the frame, the way web-apps does (`documenteditor/main`
`controller/DocumentHolderExt.js` `onShowForeignCursorLabel`).

On its own, the engine shows the label only after changes from that person have arrived, or
while the mouse is over the cursor, and takes it away again after 1.5 seconds
(`FOREIGN_CURSOR_LABEL_HIDETIME`). A cursor that only moves gets none
(`word/Editor/Document.js` `Update_ForeignCursor`). On a phone there is no mouse, and it is the name
that tells the foreign cursor from your own. So in a shared session `editor-core` has
the engine call its own `Show_ForeignCursorLabel` after every `Update_ForeignCursorPosition` and
sets the wait to the longest `setTimeout` accepts. The label stays until the person leaves
(`Remove_ForeignCursorXY`).

Presentations have no name labels: the presentation engine keeps no position for a
label (its `Update_ForeignCursorPosition` does not call `Add_ForeignCursorXY`), and it shows a
foreign text cursor only while you are in a text box yourself
(`common/Drawings/CommonController.js` `drawingsUpdateForeignCursor`).

## Comments { #comments }

The engine sends a comment whole, answers included, as it was before a change and after it, and puts the new state
in. So of two answers written at the same moment one was lost, and undoing an answer took the later ones of others
with it. `src/comment-changes.ts` (`packages/editor-core`) applies only the difference between the two states to the
comment as it is now, in all four editors, for changes of others as well as for undo. It recognises an answer by its
ID in a PDF, elsewhere by person and text. A change of others goes below the own ones not sent yet, so everyone ends
up with the order of the relay. The time does not decide, because clocks differ; only a spreadsheet shows the
answers sorted by time once it is opened again.

Two more things got in the way. In the text, presentation and PDF editors the engine drops someone else's change to
a comment while an own one is not sent yet (`common/CollaborativeEditingBase.js` `private_AddOverallChange`). And in
text documents, spreadsheets and presentations it refuses or takes back, without a word, a change to a comment whose
lock someone else holds. Both are off for answers and resolving; deleting asks for the lock except in a spreadsheet.
One refusal stays: in a presentation an answer is lost while someone else deletes its slide (`slide/Editor/Format/Presentation.js`
`Document_Is_SelectionLocked`). Whoever deletes a comment also takes an answer with it that someone writes at the
same moment.

The first comment on a shape or highlight in a PDF is the shape's own text, so there is room for one only. The engine
sends text, person and time as changes of their own (`pdf/src/document.js` `AddComment`), and of two written at the
same moment one was lost. `src/pdf-comments.ts` adds it as one change like an answer, and in
`src/pdf-comment-changes.ts` the later one at the relay becomes an answer to the earlier one, also on a text box.
Whoever undoes or deletes the earlier one without having seen the later one takes only their own away: the later one
moves up, with the answers after it. An undo never takes the later one.

Adding and deleting a comment on a slide needs the same care. The presentation engine sends only the place in the
slide's list, and the others remove whatever stands there now (`common/Drawings/DrawingsChanges.js`
`private_RemoveInArrayLoad`): when two people deleted different comments at the same moment, a third one was gone
from the file. `src/list-changes.ts` removes the comment that is meant, also for undo, and puts a change of others
below the own ones not sent yet.

The slides themselves are such a list, and moving one means taking it out and putting it in. When two people moved
the same slide at the same moment, the engine left out one of the removals and put the slide in twice; so did undo
after one person had moved a slide and another had deleted it. With `src/list-changes.ts` a slide that is there
already changes its place instead: it ends up where the last move at the relay put it. Undoing a deletion leaves a
slide that is back already where it is. If someone deletes a slide while someone else moves it, the later one counts
too; a slide that comes back this way has lost its comments, also in the file, until the deletion is undone.

In a PDF the engine also sends whether a note is resolved a second time on its own, so an answer could reopen it for
some; `src/pdf-notes.ts` leaves that out.

While the engine takes in changes of others, it refuses every edit, a comment's too, and says nothing. In the text,
presentation and PDF editors an answer, resolving and deleting therefore wait as long as it holds its global lock
(`src/comment-wait.ts`). It also holds it while it waits for the relay, while the connection is lost, and in a text
document in “Final”, “Original” and the preview of a mail merge: there the answer appears only afterwards, and whoever
closes the document before loses it. The command waits, not the call to the engine: the call carries the whole comment
and would take away an answer that came in meanwhile. A spreadsheet refuses no change to a comment then, but while an
undo waits for the relay the commands wait too: afterwards the engine sends only the undo and clears its history
(`cell/model/CollaborativeEditing.js` `sendChanges`). A new comment does not wait for that, except
[in a text document](#commenting-together) that several people have open: when the engine refuses it, the panel says so
and keeps the text.

A cell holds one comment, but two people can comment on the same empty cell at the same moment. The first to send
keeps the comment, and the text of the second becomes an answer to it (`src/comment-same-cell.ts`). The second does
that alone: a foreign comment on a cell whose own one is not sent yet came first, because everyone takes in the
others' changes before sending ([One saves at a time](#one-saves-at-a-time)). It happens before the engine sends,
unless the others' changes need a font not loaded yet: then the others see two for a moment. A comment that is moved
or sorted onto the cell at that moment is treated the same way. In merged cells two comments can still meet, if one
person merges them while the other comments.

### Commenting on text together { #commenting-together }

A new comment on text in a text document waits for the paragraph when several people have it open. For its marks the
engine splits the run at the word: it puts a copy of everything behind it into a new run and takes that out of the old
one (`word/Editor/Run.js` `Split2`), without waiting for the relay (`word/api.js` `asc_addComment`). When two people
commented in the same paragraph at the same moment, both copies went in, and the text was there twice. So
`src/comment-lock.ts` first asks for the lock and comments once the relay has granted it; after a refusal it asks again
as soon as the paragraph is free. The relay gives the lock back with the change itself, so the second person splits what
is split already. That takes one round trip, for the second person a few more.

The comment also waits while the engine takes no input, as right after someone joins, and it comes after everything
typed before it. Meanwhile the panel's button is busy, and typing and clicks
[wait](#typing-while-the-engine-is-busy), or the comment would end up elsewhere. After 10 seconds at most, also when
the connection is lost, the panel says that the comment was not added and keeps the text. It says so at once in a
content control locked against editing, in “Final” and “Original” and in the preview of a mail merge. Whoever types in
the paragraph meanwhile waits as after someone else's Enter. Someone working alone does not wait.

Undoing such a comment joined the run again: the engine put the text back into the old run and removed the new one, with
whatever others had written in it, and if they had commented there too, their copy stayed as well. So
`src/comment-undo.ts` leaves the run split if someone else has changed it since and takes back only the comment and its
marks. What the person had typed into that run before the comment can then no longer be undone.

In a spreadsheet and a presentation a new comment does not wait for the relay's lock, nor does deleting one
anywhere. For a new one the engine asks for one on its own new ID, which nobody else can hold: without an answer the
text was lost, and with a late one a second try made a second comment. A deletion that waited came too late when the
comment had become an answer meanwhile.

## Losing the connection { #losing-the-connection }

The channel reconnects on its own, with a growing pause of up to five seconds, 20 times in a row
(`RECONNECT_ATTEMPTS` in `packages/editor-core/src/collab.ts`). The pauses add up to some 90 seconds, and
the attempts themselves come on top: an update of the server may take that long. Then it gives up, or
at once if the relay closed the socket for good (4401, 4403, 4404), and the document has to be
reopened. Someone whose sign-in ended during the break is refused before there is a socket to close, so
their editor tries to the end. Opening a file gives up after three retries.

If the connection drops before the engine has its `unSaveLock`, it sends the same changes again once it
is back (`reSave` 2, `common/docscoapi.js` `_onServerClose`), without knowing whether they arrived; of a save in
several parts, only the part without an answer, then the rest. The relay knows: when the engine asks for the save
lock, it names the length of the log it last heard of (`syncChangesIndex`). If the log was longer when it came back,
an answer was lost, and if the changes are also that person's newest in the log, the relay only acknowledges them
(`apps/server/src/collab/resend.ts`); otherwise the others would get them twice. The same text alone proves nothing:
pressing Delete twice before two equal letters gives two equal changes. With a `deleteIndex`, it is enough that the
changes are in the log at exactly that place. The acknowledgement names that place only if nothing came after the
changes; otherwise the engine would count on from there, and its next save would cut the others' changes. An engine
that names the whole log, with its own change at the end, has had its answer. This comes before the check for a
save too late, because what others saved since is behind these changes. Only if parts are still missing and someone else has saved, the engine has to reopen the
document: the others apply all parts with the last one.

While the connection is gone, the engine starts its `Disconnect` action and accepts no edits
(`common/apiBase.js` `CoAuthoringApi.onDisconnect`); the editor's status line says
“Reconnecting…” until the action ends. The PDF editor leaves an open form field or text box then and would drop what was
typed there, so the editor takes it over just before (`document.ts` `leavesInputWhenLost`). A spreadsheet cell stays open
and is taken over once the connection is gone for good. Either way the editor answers the engine's requests for locks itself
(`packages/editor-core/src/lost-locks.ts`): without an answer, the engine would take its last change back after ten
seconds (`common/docscoapi.js` `askLock`).

The engine comes back with its old session ID. The relay
restores the session if it issued that ID or the file's previous session,
which ended with everything saved at the version the new session opens, and the client was there up to
its last change (a session that started fresh because the previous one waited an hour with
nobody in it lacks the changes the engine's copy may have, so the engine has to reopen the
document), if nobody else has changed the document in the meantime (the last change by someone
else is the one the client saw last, `lastOtherSaveTime`) and the blocks the
engine still holds pass the same check as with a `getLock`: a text lock that someone
else has taken in the meantime stays theirs, and a spreadsheet or slide block that the editor's rule
refuses ends the restore (“Restore error. Locks not checked.”,
DocsCoServer.js `auth` with `getLock(…, true)`). Otherwise it answers with error 4004, and the
document has to be reopened. The same goes for a copy that may still hold someone else's change that has been
taken back since (`struck.ts`), also in the next session: only those who left after the last change to the log,
an undo included, have the copy the next one goes on from (`restart.ts` `endedOf`). If the relay has started a new session at a different version, or the
channel has given up, the channel closes and tells the engine that the reconnection failed, also an
engine that was still loading. In all these cases, and whenever the relay
sends an engine away with `drop`, the engine stays in view mode for good
(`common/apiBase.js` `setViewModeDisconnect`). Its editor saves what is left once, right away. If
that fails, the person can save by hand; once it is stored, nothing more is saved. The relay refuses
the save with 409 if it knows the copy to be old ([Saving](#saving)): always after a new session at a
different version, otherwise mostly because it lacks a change of the others or still holds one that was undone
before the previous session ended. Once nothing is left to
save, the status line says that the page has to be reloaded, and the line under the header that editing
(for a viewer: the connection) has ended; until then the status line shows the unsaved changes. If the
save fails, the line under the header says why, and to download a copy before reloading: what the relay
has not taken is only in this tab.

After 4004 or a `drop`, the engine signs off with `close` and may leave its socket open; the relay sends
it no more changes, because its editor would
count them as part of its copy when it saves (`forOutsider`,
[Undo after a save](#undo-after-a-save)). That editor also keeps the length of the log its copy holds
(`session-progress.ts` `sentAway`). A session
that takes over the IDs of the previous one also starts its user index after their indexes,
so whoever joins fresh never gets an index a restored engine is still using
(sdkjs builds its object IDs from it, `common/editorscommon.js` `CIdCounter`).

For every session ID it issues, the relay notes the account and the user index it
came with. Only that account may come back with the ID, and it gets that index back; the
index the engine announces is ignored, and only a fresh `auth` advances the session's next
index. The engine prefixes every object it creates with its index
(`common/editorscommon.js` `CIdCounter`), so two people with one index would create objects with
the same IDs.

After taking in someone else's changes, a spreadsheet reports a save without changes of its own (`unLockDocument`
with `isSave`) and sends nothing more until the `unSaveLock` arrives. If the connection breaks in between, the
engine does not ask again: it repeats only a save with changes (`common/docscoapi.js` `_onServerClose`). The
relay cannot tell whether its answer arrived, so the stand-in for the socket
(`packages/editor-core/src/frame-socket.ts`) remembers that one is missing and gives it to the engine itself, right
after the `auth` that lets it back in. The two kinds of save never wait at the same time, so this answer cannot end
a save the engine is about to repeat.

## Typing while the engine is busy { #typing-while-the-engine-is-busy }

In a text document, presentation or spreadsheet the engine repeatedly takes no input for a moment and drops
what is typed then:

- **While it applies the others' changes**, until the fonts and images they need are loaded
  (`common/CollaborativeEditingBase.js` `Apply_Changes`, in a spreadsheet `cell/model/Workbook.js`
  `DeserializeHistory`, for fonts only; `common/text_input2.js` `onKeyDown`). That is a few milliseconds,
  but longer whenever someone picks a font not loaded yet or types a character that needs one.
- **While it loads a font for a character typed**, such as the first „ or € in a text document, 野 in a cell or the
  first 日 in a presentation (`common/text_input2.js` `checkTextInput`, `common/libfont/character.js` `loadFonts`).
  That happens to one person alone, too: each of these files is edited in a session.
- **While it waits for a lock from the relay**, for example after Enter or “Bold”
  (`word/Editor/CollaborativeEditing.js` `OnEnd_CheckLock`): it holds its global lock until the answer,
  even if others' changes arrive in between.
- **While undo waits for a save**, when the change to undo is already with the relay
  (`word/Editor/Document.js` `Document_Undo`, `forceSaveUndoRequest`). If someone else is saving, it waits for
  the [save lock](#one-saves-at-a-time) first: usually a moment, but up to a minute if their engine hangs.
  If the others' changes need fonts or images, it waits for those too
  ([Undo with several people](#undo-with-several-people)).
- **While the paragraph belongs to someone else**, for example because they have just pressed Enter there or
  made it bold. The lock lasts until their save has reached the others
  (`common/editorscommon.js` `CLock.Check`).

In a presentation, letters and Backspace get through while a lock or undo is awaited
(`slide/Editor/Format/Presentation.js` `EnterText`); Enter and “Bold” do not. The lock there covers the whole
text box; while it belongs to someone else, formatting such as “Bold” and pasting are dropped, Enter and cutting
get through. A spreadsheet takes input while it waits for a lock or undo.

A font that fails to load three times would block the engine for good: it reports `LoadingFontError` and goes on
waiting. `packages/editor-core/src/engine-errors.ts` gives the font up until the file is opened again and lets
the engine draw with Liberation Sans, its Arial, instead. A character missing there too shows as a box, and in a
PDF made meanwhile it can be missing. The document keeps the text and the font's name. A file that needs a font to
open still does not open while that font is missing.

Once the file is open, a font request on which nothing at all arrives for eight seconds counts as failed too
(`packages/editor-core/src/silent-fonts.ts`), because the engine sets no limit. It is aborted, so no late answer
changes the text, and the engine asks again up to twice. A font that arrives slowly goes on loading, and so do the
ones queued behind it.

`packages/editor-core/src/held-input.ts` holds the input back at the engine's hidden input and hands it
over afterwards in the same order: keys as keys, text as text. The browser still decides which text a key
writes, so keyboard layouts, input methods and on-screen keyboards keep
working. Whatever would move the selection waits its turn as well, or the text would end up at another
place or replace what is selected: clicks and taps (`held-presses.ts`), a search, and commands such as
“Select all”, “Next change” or “Edit header” (`held-commands.ts`). A swipe and a right click are ignored
meanwhile, and commands that edit, such as “Bold” in the toolbar, do nothing: the engine refuses them. Only answering,
resolving and deleting a comment [wait](#comments). If the person has gone on to another field, the focus stays there.

Until it is in the document, what waits counts as not saved (`core-state.ts` `held`): the status line says so, and
closing the tab asks first.

In someone else's paragraph, keys that change the text wait, and so do the shortcuts for common formatting such as
bold, alignment and font size (`locked-text.ts`); in a presentation only those shortcuts wait. The same goes for all
headers and footers while someone else edits one of them, and for a text box. Until something waits, the person can
still move the cursor, select, copy, save and undo; after that, these take their turn. Enter at the end of that
paragraph goes through, as the engine needs no lock there, except in headers, footers and text boxes; a line or page
break needs one and waits. Backspace at the start of a paragraph and Delete at its end wait for the neighbour, too.

The engine does not tell when the paragraph is free again, so this is checked every 40 ms. The lock usually lasts well
under a second, and about 4 seconds with a second of delay each way. If the other person's connection breaks without
anyone noticing, it can last for minutes. So after 10 seconds the editor lets text into the paragraph in this copy. If
the other person's change still arrives later, the engine applies it as usual. Until then the paragraph takes only
what stays inside it: Backspace at its start and Delete at its end do nothing, and text does not replace a selection
but is added; otherwise the copies could differ once the other person's change is there. Keys that need the relay's
lock, such as Enter in the middle of the paragraph, are left out as well, without asking the relay: it may already have
the lock back while the other person's change has not been applied here, and the paragraph would be split twice.

If two people ask for the same paragraph at once, only the first gets it, and the other's engine takes the key back.
The key is then pressed again as soon as the paragraph is free, before anything typed after it, at most ten times;
then only that key is left out. So that the refusal takes back nothing else, the engine neither saves nor applies
others' changes while a change still waits for its lock (`relay-lock.ts`).

What is kept this way gets into the document, but where it ends up depends on the engine: if the other person split
the paragraph meanwhile, the text can land in the front part. With track changes on, the engine can lose it instead,
in both copies: that happened with text added right after an earlier tracked line break behind the split. If they
deleted the paragraph, text that went in after the 10 seconds is deleted with it. Text typed while a picture or a
whole text box is selected is left out after the 10 seconds.

In a spreadsheet the engine does not refuse commands while it loads a font. A jump through the name box, switching
sheets, a new sheet, the search, undo and redo, sorting, the key for the
context menu, and inserting or deleting rows and columns wait the same way
(`afterHeldInput`); other commands, such as “Bold”, do not. A click into the name box works at once, and
one into the formula bar unless something still waits for the cell. Before a click into the sheet that waited, the
sheet is scrolled back to where the person clicked (`held-view.ts`). In the formula bar the browser writes the text itself, and the engine takes all of it once the
font is there. Only the key that ends the entry waits there, with everything typed after it, which after Enter or
Tab goes into the next cell (`held-formula-bar.ts`).

A text document holds the global lock in “Final”, “Original” and the preview of a mail merge, too, without
asking the relay, until the person leaves them; no input is held there. When the connection is lost or the
engine only shows the document, as [after a failure](#when-an-engine-fails) or a [refused save](#one-saves-at-a-time), what waited is dropped and is
not in the copy to download either. One exception: if the connection is lost while a cell is open, text that only
waited for its font, up to the first key such as Enter or click, still goes into that cell.

Cutting and pasting are dropped while something waits, and in someone else's paragraph of a text document, as the
engine does: both depend on the clipboard at the moment of the key, and handed over later they could bring its old
content into the document. Copying takes its turn; if the browser refuses it by then, nothing is copied.

### Joining and deleting paragraphs { #joining-paragraphs }

In a text document Backspace and Delete ask for no lock during fast co-editing (`word/Editor/Document.js`
`OnKeyDown`, `DontLockInFastMode`), not even when they take a paragraph out of the document. If one person deleted a
paragraph while another joined it with the next one, both paragraphs were gone: the next one's text had moved into
the deleted one. If the document had no others, it was empty inside, and that engine threw at every step.

So `packages/editor-core/src/paragraph-locks.ts` has them ask as Enter does where they join or remove paragraphs: at
the edge of a paragraph, or with a selection that covers several paragraphs or starts or ends with one. One person
gets the paragraphs, and the other's engine takes the key back. It is refused as well if the other person's change has
arrived but is not applied yet, although the relay has the lock back by then. Of several paragraphs the relay grants
the free ones even when someone else holds another; after a refusal the editor gives those back within about a second,
otherwise they would stay locked for everyone. The key then comes again as Enter does,
but only if it would still hit the same: after the paragraph is deleted, Delete does not join two others. A selection
across two paragraphs reaches to the end once they are joined, so the key is left out, and the selection is dropped
before anything typed after it goes in.

Typing over a selection of several paragraphs still asks for no lock, and presentations are not covered.

### Undo with several people { #undo-with-several-people }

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

A spreadsheet accepts input while the undo waits, but then sends only the undo and drops the rest
(`cell/api.js` `_onSaveChanges`). If the person who undid has changed something else by then, that is sent
instead and the undo is dropped, without a message: what they wanted to take back stays for everyone. The
next undo takes back the newer change, the one after it that one. If the others have left by then, neither
can be undone any more, because the engine then no longer uses the shared history
(`cell/view/WorkbookView.js` `undo`).

After taking back, the engine restores the selection. If table cells or text in them were selected that are
gone now, as after inserting a column in a text or on a slide, it can throw: `SetContentSelection`
(`word/Editor/Table.js`) takes the column's number for a row's, and the table may have fewer rows. It then
keeps the request, and the next save takes back one more change. So `editor-core` drops a selection that reaches into
a table before every such undo and clears the request even after an error. Whoever formats cells and undoes it
has to select them again. One gap is left: if the table is inside a content control and the selection starts
outside the table, the error still comes, and the person who undid sees the removed column until the table
changes; no text is lost. If the cursor ends up in a cell that a vertically merged one covers, it moves to the
visible one, or nobody would see what is typed next.

With several people, "Undo" takes back only the person's own changes: the engine keeps everyone's changes in one shared
history and remembers where in it its own ones are (`common/collaborativeHistory.js` `OwnRanges`). But if someone
undoes alone what the engine has already sent, it does not keep up with the [cut log](#undo-after-a-save):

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

## When an engine fails { #when-an-engine-fails }

After an error it did not catch, an engine leaves the session on its own
([The editing engine](engine.md#when-the-engine-fails)): it takes no more changes from the others and
sends none, while its WebSocket stays open. What it throws while it handles a message from the relay counts too:
the socket belongs to the app's window, so `frame-socket.ts` reports the error in the engine's own frame. Otherwise
the engine would not notice, and “Save” would write its broken copy. The engine signs off with `close`, so the relay
no longer counts the person as taking part: their locks are free again, and they get no more changes from the others. That
editor saves nothing any more, not even the rest that one the relay sent away still saves
([Losing the connection](#losing-the-connection)): its copy may be broken. The others go on and save as usual.
What the relay already had is in the log, so it is there again after “Reload”, and the editor opened
then saves it. If the person leaves instead and nobody who may edit is in the session, nobody saves
it: once the last viewer has left too, the log waits an hour ([Saving](#saving)), in the desktop app
only as long as the app runs. What had not reached the relay is only in the copy the person can download.

## Saving { #saving }

The session lives in the server's memory, and its log in the database as well
([Restarting the server](#restarting-the-server)). It ends when the last person leaves, once a
saved version holds its whole log; until then it stays, so that someone whose
connection dropped before their editor saved can restore it, and whoever opens the file
next opens the session's version, plays the log and saves it. A
version saved from outside the session in the meantime (a restored
version, an upload, an MCP edit) is newer than the waiting changes and wins: the
next person opens it, as without the session. A save by the session itself that
arrived after its editor's connection had dropped does not count as from outside. The
file route announces a save before it stores anything (`hub.ts` `begin`), and the
last person to leave ends the session only if a saved version holds the whole
log and no save is running: one that arrives later is the newest version
and can contain less. A session whose log a late save completed
stays until the next person or a restore. A server restart keeps the session; an hour with
nobody in it does not. That is why the editor saves on its own.

A session with nobody in it waits an hour (`IDLE_SESSION_MS` in `hub.ts`); then it
ends, and changes no saved version holds are gone, from memory and from the database. A
client that lost its connection gives up long before. The log has an upper limit too
(`src/collab/limits.ts`): 100,000 changes or 64 MiB. A change beyond that is
not accepted; the relay sends the engine `drop` (sdkjs `c_oCloseCode.drop`), which disconnects
for good and stays in view mode, with download still possible. The server accepts
WebSocket messages up to 8 MiB (`maxPayloadLength` in `main.ts`) and closes the socket on
a larger one; the engine splits its changes into messages of about 1.5 MiB
(`common/docscoapi.js` `websocketMaxPayloadSize`).

All sessions share one process, so the relay counts how long the messages of each account take
(`src/collab/turns.ts`). An account may use one second at once and a quarter of the time in the long run;
beyond that its messages wait, in order across all its connections, and those of others go first. Nothing
is refused for it. If more than 64 MiB of one account's messages are waiting, the relay closes the
connection. An engine does not get there: it sends the next part of a save only after the answer to the last.

Saving works as without collaboration: the editor converts its copy to .docx and
saves it as a new version. All copies normally have the same content, so one person's save
saves everyone's changes. The saving editor sends the header
`x-schreibzeug-session-save: b:n:key` with the upload: its copy comes from the session that started at version `b`
with that key, and holds the first `n` changes of its log. A second header, `x-schreibzeug-session-cuts`,
says how often the log had been cut ([Undo after a save](#undo-after-a-save)). The file route tells the relay
(`hub.ts` `stored`), even if the editor's connection has dropped in the meantime.

- Beside it, `x-schreibzeug-session-member` names the ID the relay gave the editor when it last joined
  (`auth`). It tells whether the editor still takes part, and a copy from before
  [a restart](#restarting-the-server) from one whose editor has come back; a refused reconnection gives no new ID.
- The key is random for each session, so two sessions at the same version (one from before an
  hour idle, one after) are told apart. A session an editor can restore into,
  at the version the previous one stored, keeps that one's key and its number of cuts.
- Only a save from the open session itself marks its changes as saved; a version saved without
  the header, or from another session, is from outside.
- A save whose copy is known to be old is rejected with 409 before it stores anything, since as
  the newest version it would lose changes:
    - one from a session at another version than the file's currently open one, or from a session that
      ended with its log saved;
    - one from a session with its log saved that still waits for its editors
      [after a restart](#restarting-the-server); if its log was saved at the restart already, also
      later, from any editor that has not joined since;
    - one from an editor that no longer takes part and whose copy lacks a change; once nobody who may
      edit is in the session, only if a saved version holds that change: the session waits with the
      others, and if nobody comes back, the copy is all that stays.

  After a server restart the relay knows the open and the ended sessions from the database (an ended
  one if it ended at most an hour before). Otherwise a save from a session it no longer knows is
  stored: the editor's copy may be the only one of its changes.
- An editor loaded before sessions had a key sends `b:n`; the relay knows its session by the
  version alone.

Versions are numbered as they are saved, so the index of the
newest is what is saved, even if it is lower than that of an earlier one (a
slower save that began before a faster one). The relay sends
`{"type":"schreibzeug:saved","index":n,…}` with it to everyone (and to everyone who joins later), so
every editor knows whether the session is ahead of the saved file.

Each editor counts the log from the relay's messages
(`packages/editor-core/src/session-progress.ts`): `authChanges` carries the whole log,
`saveChanges` and `unSaveLock` the length of the log after the newest change. The engine's own
“modified” flag does not help here: in fast co-editing it drops
as soon as the relay has a change. “Not saved yet” and the warning before
closing the tab therefore mean: the engine has changes it has not sent, or
the log is ahead of the saved version.

An image someone inserts is first stored on the server (`POST /api/files/:id/media`);
the change carries only its name. An engine that comes across a name it has no URL
for asks the relay, the way it would ask the Document Server
(`common/CollaborativeEditingBase.js` `SendImagesUrlsFromChanges`:
`{"type":"rpc","data":{"type":"pathurls","data":["media/<name>"]}}`, answered in
DocsCoServer.js `startRPC` with storage URLs). The relay answers with the file's image route,
`/api/files/<id>/media/<name>` (`mediaAnswers` in `src/collab/media-rpc.ts`), so every copy, including
one that joins later and plays the log, can show the image and write it into the file
it saves.

When the log is ahead, the author of the newest change saves three seconds later, everyone
else after fifteen, in case that person has left. Every new change restarts the wait.
While a text field of a PDF form or a text box on a PDF page is open for typing, that person's
editor waits until it is left, because saving ends the typing and the keys after it would be lost
([PDF](pdf.md)); the others save as usual. A cell open for typing in a spreadsheet is another case
([below](#saving-with-an-open-cell)).
A save requested while one is running follows it. Every save is
a version, so a session leaves several versions behind.

Before it takes the copy, a save lets the engine send what the relay does not have yet
(`packages/editor-core/src/send-pending.ts`, with `asc_Save(true)` like the engine's own autosave) and
waits for the `unSaveLock`. While someone edits alone, the engine on its own sends only one to two
seconds after the last key; a version saved before that would hold changes the log does not count
yet, and the same content would be saved again right after. A PDF field being typed into is taken over
first, as saving does anyway. The save does not wait if the connection is lost, if the session is over for
this editor ([Losing the connection](#losing-the-connection)), or while a cell is open,
which sending would close. If the engine cannot send right now (`_saveCheck`: a slide show is running, say,
or a shape is being dragged in a spreadsheet), it waits only for changes of others, as described below.

Making the copy of a PDF ends typing into a field. So a save also makes one before it sends, and keeps
that one, with what it held then, if someone is typing into a field again afterwards
(`copyAfterSending`).

What others change meanwhile is in the log before the engine has applied it. So the save also waits
until it has (`_haveOtherChanges`), and then names in `x-schreibzeug-session-save` only the changes its
copy surely holds (`heldIndex` in `session-progress.ts`); with a cell open for typing that can be fewer
than the log has. Then the log stays ahead, and someone saves again. All of this takes two seconds at
most. If the relay does not answer by then, it saves anyway and goes on saving, but slowly, after
fifteen seconds: until the relay answers, the engine does not always tell whether something new came
after the copy.

While the engine loads a font it sends nothing, so a copy made then holds changes the log does not count. If the font
arrives during the upload, the text that waited for it is in the document but not in that copy. The engine's undo
history tells: if its last step is no longer the one the copy had, or holds more (a paste starts its step before the font
loads and fills it afterwards), the document stays “not saved yet” (`document.ts` `savedMarks`) and is saved again on
its own.

#### Leaving the document { #leaving-the-document }

Once its editor has left, the server may refuse a copy that is still waiting: its session may have ended,
or the copy may lack a change. And what no copy holds yet, such as the last words typed, would be gone.
So every way out within the app first saves what is open and then leads where the person last wanted to go
(`apps/web/src/editor/use-leave-after-save.ts`, for every editor, text files included): the buttons, the
browser's back and forward, an older version, a page Kontext asks for. The router's history asks before each
of them. With nothing of one's own unsaved it goes at once and makes no version: what only others changed stays in
the log, and they save it.

- The status says “Speichert …” meanwhile. Pasted pictures still on their way are waited for first, also if the
  paste began during the save.
- A dialog (`leave-dialog.tsx`) asks whether to stay or to leave without saving only if the save fails, takes
  longer than ten seconds, or is not possible: after [an engine failure](#when-an-engine-fails), once the engine is
  disconnected for good, also because the person may no longer edit or open the file, or when a text file has
  been [saved by someone else](text.md#saving). If a slow save arrives while the dialog is open, the person
  leaves without answering.
- The way to the sign-in page is always free: without a session nothing could be saved.
- Closing the tab cannot wait for a save; there the browser asks (`save-status.tsx`).
- If the relay has not answered within the two seconds a save waits for it (above), the version holds text the
  relay does not have. If its author leaves then, the next save of someone else, whose copy never got that text,
  becomes the latest version without it. It is then only in the older version (#545).

#### Saving with an open cell { #saving-with-an-open-cell }

What is typed into a cell is not in the document until the cell is left, and as long as it is open the
engine sends nothing, applies nothing of the others and calls the document modified
(`cell/api.js` `_autoSaveInner`, `asc_isDocumentModified`). So the editor decides itself
(`packages/editor-core/src/cell-saving.ts`):

- **Saving on its own** leaves the cell alone and saves what is in the document once. After that only a
  new change counts (`isChanged`: the engine's undo history), so an open cell does not make a version every few
  seconds. If a change of the others is still to be applied, it waits, because its copy would lack it.
- **Saving by hand**, or downloading the file, takes the text along. For the copy it is put into that one cell, as the
  engine does to check a value against the cell's data validation (`setValueForValidation`), the formulas that depend on
  it are calculated, and right after the copy both are put back. Nothing of this goes into the undo history, to the
  others or to the screen, and the cell stays open. The others get the text once the cell is left.
- A copy goes without the text if the cell cannot take it yet: a formula just begun, a value its data validation
  refuses, the head of a formatted table (its text also names the column), a cell of an array formula, or an input
  method that is still composing. The same goes for text that changes how many neighbouring cells a formula with several
  results fills, such as `=SEQUENCE(A1)`: the engine does not reliably make such a range large again
  (`packages/editor-core/src/cell-arrays.ts`).
- If the text is dropped (Esc) after such a copy, the next save follows on its own (`isLeft`), also when the answer to
  the first one was lost and nobody knows whether it arrived.

Text in an open cell that no copy has counts as unsaved (`typing` in `core-state.ts`): the status says so, and
the browser asks before the tab closes. A cell that is only open does not.

### Undo after a save { #undo-after-a-save }

As long as someone edits alone, an undo makes the log shorter: the engine sends a `deleteIndex` and
the relay cuts the changes it had already taken (`word/Editor/CollaborativeEditing.js`
`Send_Changes`, `cell/api.js` `_onSaveChanges`; with several people the engine sends the reverse as
new changes instead). If the newest version holds one of the changes cut, it no longer matches the
log, even an empty one. The relay then counts nothing as saved and tells everyone right away, with
the log's length and how often it was cut, as in every `schreibzeug:saved` within the session:

`{"type":"schreibzeug:saved","index":-1,"length":n,"cuts":c}`

The session stays until a version holds what is left.

The length alone would not show this: typing right after the undo puts new changes into the same
message, and the log may be as long as before. For the same reason a save names the number of cuts
its copy knew. A copy made before a cut that arrives after it becomes the newest version but may
hold what was undone, so its index is -1 too, and the next save follows. `length` is there because
the engine's messages do not always give it (`unLockDocument`, an answer lost with the connection).

A connection outside the session, before its `auth` or refused, and an editor that is late
([Waiting for the first editor](#waiting-for-the-first-editor)) get nothing of what the others cause
but the index (`src/collab/saved-log.ts` `forOutsider`): their copy may lack changes the length
counts, and an engine still loading would keep a change that is undone before its `auth`
(`common/docscoapi.js` `_updateAuthChanges`).

`cuts` is in the database with the log, also for a session that has ended, so a save whose copy was made
before a restart and arrives after it is measured by the same count (when it gets 409 instead:
[Restarting the server](#restarting-the-server)). A session written down before migration 0012 starts at 0.

An editor loaded before the relay counted cuts sends no `cuts` and skips a message with -1: its saves
count by their length, and until it is reloaded, it may save again and again after an undo, or in a
spreadsheet not at all.

A copy can still hold changes the engine has not sent: the save could not wait for it
([Saving](#saving)), or someone kept typing meanwhile. If they are undone before it sends them, the
engine sends nothing and the relay never hears of it, while the newest version still holds the text.
So a copy notes where the log stood if it was ahead of it (`unsentAt` in `session-progress.ts`); if the
engine then has nothing to send and the log has not moved, the document counts as changed and is
saved again. The same goes if the engine has sent the text meanwhile and then cuts it again: the log is
back where the copy noted it, only with one more cut.
Both hold too if the answer to the save is lost: the server may have stored the copy
(`markMaybeSaved` in `document.ts`).

## Restarting the server { #restarting-the-server }

The relay writes every change to a session's log into the database before it takes it, in one
transaction per message (`src/collab/journal.ts`; tables `collab_sessions`, `collab_session_ids`
and `collab_changes`). DocsCoServer keeps its log in a database as well
(`DocsCoServer.js` `saveChanges`). A message is in the database whole or not at all, and nobody
gets a change the database lacks. If the write fails (a full disk, say), the change is not taken:
the engine gets `drop`, as with a full log, and keeps its copy to download; the others go on.

On start, the hub loads the sessions that were open, as if everyone had left at that moment, and
each waits up to an hour for its editors (`IDLE_SESSION_MS`), also one whose log a saved version
holds: if it ended at once, the next one would start at the newer version, and the open editors
would have to reopen the document. Only one with everything saved whose starting version is gone ends
at once: whoever opens the file would load that version and get a 404 for as long as the session
waits. The server keeps the starting version of an open session when it
[thins out](files.md#versions), but earlier releases did not, and it does not know of a session left
out by the memory budget below. The hour starts anew with every restart.

Until someone who may edit is in the session, it does not end when a viewer leaves, and once a saved
version holds its log, a save from it gets 409: the copy may lack a change, or hold text that was never
sent. After that it is a session like any other, and ends when the last person leaves with everything
saved; unless its log was empty, whoever comes back later has to reopen the document. One exception
stays: if a saved version held the log at the restart already, an editor that has not joined since gets
409 as long as the session is open, because the others' next save would overwrite what only its copy
holds. So does an editor from before editors sent their ID; it has to reload.

An engine whose channel has not given up yet comes back with its session ID and restores its session as
in [Losing the connection](#losing-the-connection); after that the hour is for a save by hand and for
whoever opens the file next. Whoever opens the file gets the whole log in
`authChanges`; apart from that 409, a save from the session counts as its own, and one from a session
at an older version gets 409.
Locks are not written down: a returning engine announces the blocks it still holds in its `auth`,
and they pass the same check as after a lost connection.

The start stays within a memory budget (`LOAD_BUDGET` in `src/collab/limits.ts`, four logs at
their upper limit: 400,000 changes and 256 MiB, the bytes counted in UTF-8, never less than the
log's limit counts): the hub loads the sessions with unsaved changes first,
the most recently changed ones before the others, skips one that no longer fits, and leaves the rest
in the database until their hour is up or someone opens the file; their editors cannot restore and
reopen the document, as before this log existed.

The log goes when its session ends. With everything saved, only the session IDs stay, so that
editors can restore into the next session; an ended session older than an hour is dropped on the
next start. The rows belong to the file and are deleted with it, overwritten rather than only
freed (SQLite `secure_delete`); stopping the server empties the WAL (`src/db/database.ts`). A
[backup](installation.md#backups) copies the database in one transaction and so holds whole
messages only.

Each message with changes costs a transaction. On the test machine that is about 0.2 ms for one
change and 0.7 ms for twenty, against 0.03 and 0.24 ms in memory only; typing sends about one
message a second per person. Loading a full log (100,000 changes, 57 MiB) at the start takes
about 0.2 seconds. The local server of the desktop app (`apps/local`) has no database and keeps its
sessions in memory only.

## Tests { #tests }

`apps/server/test/collab.test.ts` covers the session functions and the hub, `locks.test.ts` the
locks, `collab-limits.test.ts` the log's upper limit and the end of idle sessions,
`collab-revocation.test.ts` the closing of sockets when access or the sign-in ends,
`collab-session-key.test.ts` the key that tells a session's saves from another's,
`collab-save-lock.test.ts` who may save when, `collab-save-refused.test.ts` what follows a save too late,
`collab-undo.test.ts` a log cut by an undo, `collab-join.test.ts` waiting for the first editor,
`collab-join-late.test.ts` who counts as late, `collab-join-taken-back.test.ts` an undo others already have,
`collab-journal.test.ts` the log across a restart (restore, two tabs, cleaning up, the upper
limit), `collab-journal-gespeichert.test.ts` the same for a session with everything saved,
`collab-journal-ausgeduennt.test.ts` the same once its starting version has been thinned out,
`collab-journal-absturz.test.ts` a failed write, a hard stop while writing and a backup
while writing, `collab-journal-angriff.test.ts` attacks on the written log,
`collab-journal-budget.test.ts` the memory budget on start, `collab-journal-migration.test.ts` sessions
from before migration 0012, `collab-restart.test.ts` saves after a
restart,
`collab-left-while-reconnecting.test.ts` a file replaced after someone left it while reconnecting,
`collab-last-save-after-replace.test.ts` the last save of someone who comes back to a replaced file,
`collab-resend.test.ts` and `collab-resend-angriff.test.ts` changes sent again,
`collab-undo-while-away.test.ts` an undo while someone is away, `collab-away-again.test.ts` several breaks in a row,
`collab-refused-lock.test.ts` what a refused engine hears, `collab-many-locks.test.ts` very many locks,
`collab-turns.test.ts` how accounts share the server's time,
`collab-shifted-lock.test.ts` locks after rows and columns moved,
`packages/editor-core/test` the channel, the socket stand-in, the counting of saves, the held input, an undo
that comes too early, the shared history after an undo and changes to comments.
`e2e/comments-together.spec.ts` has two people answer and resolve the same comment in every editor,
`e2e/comments-undone.spec.ts` undoes an answer meanwhile. `e2e/pdf-first-comment-together.spec.ts` has two people
write the first comment on the same shape in a PDF, with undo, deleting and answers.
`e2e/save-order.spec.ts` lets two and three people type lines at the same time, each in their own
browser, and compares all copies and the file.
`e2e/undo-save.spec.ts` undoes a saved change in every editor and counts the versions, also with as
much typed again, with a redo, right after saving by hand, before the engine was allowed to send, while
a save is running and with two people, and compares the copies when someone joins right after an undo.
`e2e/undo-others.spec.ts` undoes a saved change alone, has someone else join and write, and undoes everything left, in
every editor: what the other person wrote has to stay. In a spreadsheet a third person who joins then has to see
what was written before the undo.
`e2e/save-once.spec.ts` counts the versions after a job of the assistant and after typing and saving
at once, and checks that nothing is lost when someone keeps typing, also into the next PDF field or
cell, leaves right after saving, the relay does not answer, or someone else's change arrives during the
save or while a cell is open.
`e2e/lost-empty-save.spec.ts` breaks the connection right after someone else's entry in a spreadsheet, once and twice,
and checks that both go on seeing each other's entries and that the file has them.
`e2e/same-cell.spec.ts` has two people type in one cell at the same moment, also on a slow line.
`e2e/collaboration.spec.ts` opens the same file in two browser contexts: both type and see
each other's text; one loses its connection for six seconds, comes back with what was typed just
before, and keeps editing; one cannot go on after a restart and is told so; a change is saved without
anyone pressing “Save”; two people fill a spreadsheet; two edit different text boxes of a slide; and each person sees the other's
name above their cursor, even after the 1.5 seconds after which the engine would otherwise take it away.
`e2e/ended-open-input.spec.ts` breaks the connection while a PDF field or a cell is open, for a moment and for good,
alone and with two people. `e2e/leave-reconnecting.spec.ts` leaves a document while the editor still tries to reconnect.
`e2e/undo-while-loading.spec.ts` undoes in a text, a presentation and a spreadsheet while fonts load for someone
else's change, and types on; in a text also when that person leaves meanwhile; in a spreadsheet it also types
right after the undo, and deletes a row and makes a cell bold while the undo waits.
`e2e/undo-column.spec.ts` inserts a table column or row in a text and on a slide, undoes it, types on and checks
that nothing else is gone.
`e2e/typing-together.spec.ts` holds the font files or the relay's answers back and types meanwhile: keys,
an input method, the clipboard, undo, clicks, a search, commands that move the selection, a phone,
another field, and an engine that fails; in a presentation, keys and “Select all”.
`e2e/joining-together.spec.ts` has two people delete and join the same paragraphs at once, also on a slow line and
after the other's save, undoes it, and lets an engine fail while it applies a change.

`e2e/engine-failure.spec.ts` lets one person's engine fail: what the other types afterwards stays in
the newest version, and every editor shows the notice, gives the copy and opens the file again.
