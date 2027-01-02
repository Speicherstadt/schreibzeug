<a id="collaboration-protocol"></a>

# The relay protocol

For developers: how the relay in the server replaces a Document Server. For using it, see [Editing together](https://schreibzeug.app/collaboration.html).

Several people edit the same file at the same time. Each editor has its own engine; what
one person types reaches the others as engine changes, through a relay in the Schreibzeug server.
There is no Document Server: the relay speaks the part of its protocol that `sdkjs` needs,
the way CryptPad runs the same engine without one.

```
browser A: engine ──fake socket.io──▶ CollabChannel ──WebSocket /api/collab/:fileId──┐
                                                                                      ▼
browser B: engine ◀─fake socket.io─── CollabChannel ◀───────────────────── apps/server: hub ─▶ session
```

## Joining a session

The relay needs a session, like the rest of the API, and checks every connection against the file;
the name the others see is that of the signed-in user ([Accounts](https://schreibzeug.app/accounts.html)).

1. The editor page opens a WebSocket to `/api/collab/:fileId` (`joinSession` in
   `packages/editor-core/src/collab.ts`).
2. The server answers with a first message of its own, `{"type":"schreibzeug:session","baseVersion":n,"key":"…"}`: the
   file version the session started from and the session's key ([Saving](collaboration-saving.md#saving)).

   The first person to open a file starts the session at the file's newest version; everyone after them gets the same
   version. If a late copy starts the session over ([Saving](collaboration-saving.md#saving)), everyone connected gets
   the message again, with the new version.
3. The page loads the bytes of this version (`GET /api/files/:id/content?version=n`), converts
   them and starts the engine in online mode. The engine then authenticates, gets all
   changes since the session started (`authChanges`) and plays them on top.

Everyone opens the same bytes and applies the same changes in the same order, so
all copies match, except in the rare cases under [One saves at a time](#one-saves-at-a-time). A PDF takes the same path, without the conversion: the engine opens
the PDF itself, and saving writes the changes into it ([PDFs](pdf-together.md#together)).

### Waiting for the first editor

Whoever edits alone takes back an undo by cutting the log, and the engine sends that only up to two seconds later
([Undo after a save](collaboration-saving.md#undo-after-a-save)). Someone who got the log before that would keep the undone change in their
copy.

So the second editor waits, as with DocsCoServer (`DocsCoServer.js` `endAuth`, `checkEndAuthLock`): the relay answers
their `auth` with `waitAuth` and tells the first editor with `connectState` (`waitAuth: true`). That engine switches
to co-editing (`common/apiBase.js` `_unlockDocument`), cuts what it still has to take back, and says so with `unlock`
in `unLockDocument` or at the end of a `saveChanges`.

Only then does everyone waiting get the log (`src/collab/joining.ts`).

- Viewers do not wait: their engine follows a cut (a spreadsheet [opens anew](#undo-for-viewers) for it). Nor does anyone who joins two or more editors, unless
  the first one is still being waited for: then they wait along (with DocsCoServer they get the log at once).
- An engine answers as soon as it is not busy: usually within milliseconds, also in a hidden tab. On a slow device in
  the middle of typing in a large document it took up to 18 seconds.

  If the first editor leaves, or has not answered after 20 seconds (`JOIN_WAIT_MS`), the others get in.

  Each part of a save that comes in parts starts the 20 seconds again, as in DocsCoServer, but after 45 seconds in all
  (`JOIN_LIMIT_MS`) the others get in anyway: their editor gives up opening after 60.
- An editor that is late (a sleeping computer, say) stays in the session, but until it answers it gets none of the
  others' changes, only who was let in when the wait ended and how much is saved.

  Its engine would count its `deleteIndex` from the new end of the log, and nobody could tell what it takes back.

  The relay keeps nothing aside for it, only where in the log it is behind, so a silence of hours costs no memory
  beyond the log and its upper limit.

  With its answer it gets what it missed and goes on.

  It has to go, with `drop`, if the copies would differ afterwards: if it takes back what the others already have, or
  adds something of its own after changes its copy does not have yet. (After a reconnect, what it sends again and the
  log already holds is only acknowledged, [Losing the connection](collaboration-saving.md#losing-the-connection): its engine switches after
  that answer.) Then it has to open the document again; what it had not sent is only in its own copy.

  The relay counts that copy as holding nothing of the log (`refuseSave`), because it may lack what the engine took
  back: its save gets 409 while others are editing or once a saved version holds any of the log.
- An editor that reconnects while others edit has to switch too, because it may have undone something just before the
  connection broke. If the others were in its `auth`, its engine would switch without saying what it takes back
  (`_onAuthParticipantsChanged`).

  So the `auth` names only itself and the viewers, and a `connectState` with everyone and `waitAuth: true` follows.

  Until it answers, whoever was waiting for its old connection waits for the new one (the 20 seconds start again, the
  45 do not), and otherwise it counts as late.

  If it comes back as a viewer, nobody waits for it.
- When it switches, an engine that is not late can also take back something of its own that another editor already
  has, for example if both had lost the connection and it came back first.

  Then it has to open the document again ([One saves at a time](#one-saves-at-a-time)): whoever edits ignores a cut.
- The other way round, someone comes back while a save of the engine that was alone is still on its way and cuts the
  log.

  That save may bring new text, so it counts, and whoever holds what it cut has to open the document again
  (`src/collab/struck.ts` `holdersOf`).
- If several lose access at the same moment, those who wait go first (`waitingFirst`). Otherwise the
  first editor's leaving would let them in, and they would get the log.

Whoever is away while the log is cut is refused when they come back
([Losing the connection](collaboration-saving.md#losing-the-connection)), viewers too. The engine names only the time of
the last change of someone else it has, so the relay gives every change of a session a time of its own, also within one
save (`struck.ts` `nextTime`); DocsCoServer gives all changes of a save the same one. A viewer who was there for the cut
and then loses the connection is refused as well, unless someone has changed something since, because the relay does not
see whether their engine still got it.

Two gaps are left, both only when a connection breaks at the wrong moment. Nobody is told, and the copies differ:

- The first editor's answer is lost on its way.

  The engine has already forgotten what it was taking back (`word/Editor/History.js` `RemovePointsByDeleteIndex`) and,
  once it is back, answers without a `deleteIndex` (seen in a text document): the second editor gets the log with the
  undone change in it.
- The server restarts before an editor hears that it was refused, or before the relay notices that a viewer's line was
  dead when the log was cut.

  If the cut left nothing of anyone else in the log, they get back in with the undone change: the relay keeps the
  refusal and what was cut only in memory (`save-lock.ts` `refused`, `struck`).

### Undo for viewers of a spreadsheet { #undo-for-viewers }

Text and slides take back what was cut themselves. The spreadsheet engine cannot, because a change that came from someone
else does not hold the old value. It closes the file and opens it again in the same frame, over a new connection
(`cell/api.js` `onChangesIndex`, `common/apiBase.js` `reopenFileWithReconnection`).

- **Connection:** the stand-in for socket.io ends the channel only if the engine does not ask for a new one right away;
  otherwise the channel joins again (`frame-socket.ts` `leaveUnlessBack`, `collab.ts` `rejoin`). For the relay that is a
  new connection: it checks the rights again and sends the whole log.
- **What stays:** sheet, position, selection, zoom and images (`src/cell-reopen.ts`); of several selected ranges only the
  last one, and nothing on the other sheets. Comments that were undone leave the list. The old picture stands until the new
  one is drawn, measured at about 0.2 seconds, and up to 0.5 seconds with 350,000 cells.
- **Without network just then:** the old picture stands until the connection is back. The channel tells the engine of the
  first failed attempt, so the editor says that it is reconnecting. The engine would end that state only at its second
  `auth` (`common/docscoapi.js` `_onAuth`), so `cell-reopen.ts` ends it at the first.
- **Several undos in a row:** after reopening, the next one waits a second and then catches up with all of them, also
  with what was cut while the file was opening.
- **Cleaning up:** the engine was not made to do this often. Without `cell-reopen.ts`, each time would leave an interval,
  listeners for the mouse that count every click twice, and the old sheet in memory.

## The engine side

`sdkjs` talks to the Document Server over socket.io (`common/docscoapi.js`). It takes the socket.io client from
`window.io` if that is a function (`common/editorscommon.js` `getSocketIO`), so Schreibzeug puts a stand-in there
before the engine starts (`packages/editor-core/src/frame-socket.ts`). The stand-in passes messages as JSON text
through the channel and fires `connect`, `disconnect` and `message`, as socket.io would.

Messages from the relay are parsed with the frame's own `JSON`, because the engine checks values with `instanceof`.

To leave offline mode, the document info gets a real URL instead of
`AscCommon.offlineMode`: a blob URL of the converted document. The engine sends it in its
open command, and the relay returns it in `documentOpen`, so each engine opens the copy
it converted itself.

When the document is displayed, the editor turns on fast co-editing, as the web-apps editors do (`Collaboration.jsx`
`onDocumentReady`): `asc_SetFastCollaborative(true)`, no change marks (`SetCollaborativeMarksShowType(None)`) and
`asc_setAutoSaveGap(1)`, which makes the engine send its changes about once a second. The document info carries the
co-editing mode `fast`.

For someone who may only view the file, `asc_SetFastCollaborative(true)` also comes before the document loads
(`startViewing` in `packages/editor-core/src/document.ts`): on opening, a PDF viewer plays in the changes made so far
only if fast co-editing is already on (`pdf/api.js` `_openDocumentEndCallback`).

## Messages

The relay (`apps/server/src/collab/session.ts`) answers the messages `sdkjs` sends,
in the form `DocService/sources/DocsCoServer.js` uses:

| From the engine | The relay answers |
|---|---|
| (connection) | `license`: a valid license with editing rights. |
| `auth` | to the sender `authChanges` (the change log), `auth` (session ID, participants, locks, the user's index) and `documentOpen`; to the others `connectState`. A second editor may first get `waitAuth` ([Waiting for the first editor](#waiting-for-the-first-editor)). |
| `auth` with `sessionId` | a reconnection, see below. |
| `isSaveLock` | to the sender `saveLock: false` if it may send now, `true` if someone else is saving: the engine asks again on its own. See [One saves at a time](#one-saves-at-a-time). |
| `unSaveLock` | gives the save lock back; `unSaveLock` (-1) to the sender. |
| `saveChanges` | to the others `saveChanges` with the new changes; to the sender `releaseLock` with the locks the save gave back, then `unSaveLock` (or only `savePartChanges` for part of a longer save). DocsCoServer leaves out that `releaseLock`: a `getLock` answer crossing the save can name the sender's lock again, and the engine then refuses the sender's next Enter in that paragraph. A save without changes frees its locks with `releaseLock` for the others too: a spreadsheet sends one after someone else's rows or columns moved (`cell/api.js` `_onSaveChanges`), and with `saveChanges` the others' engines would keep the lock until changes arrive that never come (`onLocksReleased`). A save too late gets error 4004 instead, and the others get nothing ([One saves at a time](#one-saves-at-a-time)); one sent again after a minute without an answer (`reSave` 1) is ignored, because the first one has arrived. `deleteIndex` cuts the log there first: the engine takes back changes it has already sent, after an undo, or sends them again after a reconnect. The others first get a `saveChanges` without changes and with the shorter length, because a viewer's engine takes back only after it has added the changes of a message (`common/docscoapi.js` `_updateChanges`). See [Undo after a save](collaboration-saving.md#undo-after-a-save). |
| `getLock` | to everyone the locks on the blocks asked for, with their holders. DocsCoServer sends all locks each time; the engine only adds what it hears (`common/docscoapi.js` `_onGetLock`), and whoever joins gets them all with `auth`. The editor's rule decides (`src/collab/locks.ts`, ported from `_checkLockWord`, `_checkLockExcel`, `_checkLockPresentation`): text refuses nothing, but a block keeps its holder, and the engine of anyone else reads that as a refusal (`common/docscoapi.js` `_onGetLock`); spreadsheets refuse ranges that overlap someone else's on the same sheet, presentations the same slide or the same object. A refused engine hears so at once, see [Two people in one cell](#two-people-in-one-cell). A question that would need more than a million comparisons, or that would make the locks of a session larger than 16 MiB, is refused (`MAX_COMPARISONS`, `MAX_LOCK_BYTES`). |
| `unLockDocument` | cuts the log at `deleteIndex` (an undo not sent yet when someone else joins), but never someone else's changes ([One saves at a time](#one-saves-at-a-time)); with `releaseLocks` `releaseLock` to the sender and the others; with `isSave` `unSaveLock` (-1) to the sender, which waits for it before sending again. |
| `cursor` | the cursor to the others. |
| `close` | the person takes no further part, as after a disconnect; the socket stays open. |
| (the upload of a save, a cut of the log) | `schreibzeug:saved` with the index the newest saved version holds, to everyone; see [Saving](collaboration-saving.md#saving). |
| (disconnect) | `connectState` to the others; the person's locks are released. |

The rule for locks follows the editor type that people who may edit name in `auth`; a viewer's does
not count, because naming another editor would loosen everyone's locks.

`auth` passes the locks for text documents as a map and for the other editors as a list, and the `excelAdditionalInfo`
of spreadsheets goes on to the others with their changes, as DocsCoServer does. It says which rows and columns were
inserted or deleted, and the relay moves the others' range locks along (`src/collab/lock-shift.ts`, DocsCoServer
`_recalcLockArray`).

Otherwise it would refuse the free cell a lock used to be on, and grant the one someone is typing in.

The relay's own messages, `schreibzeug:session`, `schreibzeug:saved` and `schreibzeug:closing`
([Stopping the server](collaboration-saving.md#stopping-the-server)), have one schema for both sides
(`packages/files-api/src/collab.ts`). During an update an open editor and the relay can be of different versions, so
fields the editor does not know are fine, and it skips a `schreibzeug:…` message that does not fit: the engine never
sees it, and the connection and the session go on.

A skipped `schreibzeug:saved` leaves the last known index in place. Without a `schreibzeug:session` that fits, the
editor does not open the document or resume after a reconnect.

Anyone who may only view the file joins as a viewer: the hub sets `mode: "view"` in its
`auth` and ignores whatever would change the document, including the locks a viewer announces when
reconnecting ([Sharing](accounts-internals.md#sharing)). It ignores the same from every connection that is a
viewer in the session's list of participants (`incoming.ts` `isFromViewer`).

Access is checked when a connection opens, and again whenever it may have changed: after a share was set or removed
and after a file or folder was moved, put in the trash or restored, the file routes have the hub check every open
connection (`hub.ts` `revalidate`, via `src/sockets.ts`).

Anyone who has lost the file, and an editor who may now only view it, is sent out, the way DocsCoServer drops a
connection whose rights have changed: the engine gets `drop` with the sdkjs code `accessDeny` and stops reconnecting,
the connection leaves the session right away, and the socket closes with 4403.

The web app does not rely on the engine for this: whenever the socket closes or connects again, it asks for the file
anew (`apps/web/src/editor/use-session-file.ts`). Someone who may now only view it gets it opened again as a viewer,
with a short message why.

Changes the relay already had are in it; what was typed in the last moment, or a cell not yet confirmed, may be
missing, and the message says so.

Someone who may no longer open it reads “No access” in the status line and why below it; the document stays on the
screen without anything to edit it with, because what was not saved exists only there.

For the same reason a document whose [engine has failed](collaboration-saving.md#when-an-engine-fails) is only opened again with “Reload”,
and while someone is [leaving the document](collaboration-saving.md#leaving-the-document), it is only opened again if they decide to stay.

A right that changed while the network was gone shows once the channel is connected again, for the relay then lets an
editor back in as a viewer without telling the engine. Once the channel has given up, after some 90 seconds
([Losing the connection](collaboration-saving.md#losing-the-connection)), the change shows only on reloading the page.

Any other answer, such as a `401` after signing out elsewhere or a proxy's own `404` while the server restarts, leaves
the document as it is.

The job socket of the [MCP server](mcp-internals.md#editing-in-the-open-tab) is checked the same way.

A connection also ends with the sign-in session it was opened with: on sign-out, a
revoked session, a password change that signs out the other devices, or when Kontext signs the
person out everywhere ([Accounts](https://schreibzeug.app/accounts.html)), the engine gets `drop` with `sessionAbsolute`,
and the socket closes with 4401.

The hub (`hub.ts`) keeps one session per file in memory, writes its log to the database
([Restarting the server](collaboration-saving.md#restarting-the-server)) and delivers the answers; `routes.ts`
does the WebSocket upgrade with Hono on Bun. Malformed messages close the socket with code
4400, an unknown file with 4404, lost access with 4403, an ended sign-in with 4401
(`src/collab/limits.ts` `SOCKET_CLOSE`).

<a id="two-in-one-cell"></a>

### Two people in one cell

A spreadsheet asks for a lock with a new key every time. DocsCoServer compares the ranges only if one of the keys is
already taken, so two people who start typing in the same cell at the same moment both get it, and each keeps seeing
their own value.

The relay always compares, for spreadsheets and presentations: the first one gets the cell, the second is refused.
This is a deliberate difference from DocsCoServer.

An engine looks for its own key in the answer. If the key is missing, it waits ten seconds (`common/docscoapi.js`
`_onGetLock`, `errorTimeOut`), and until then what was typed counts. So the relay sends the refused engine its key
under the name of the person who has the cell, and takes it back right away (`refusal` in `src/collab/locks.ts`).

The engine then closes the cell and drops the text.

If the person pressed Enter before the refusal arrived, the value is already in the sheet, but usually not sent yet,
and they may be typing in the next cell: in a spreadsheet the engine does not wait for the answer (`Set_GlobalLock`
does nothing there), and a refusal closes whichever cell is open.

So `packages/editor-core/src/refused-cell.ts` remembers which cell each question was about and which step of the
history holds its value. A refusal closes only that cell and takes only its value back, as the text engine does itself
(`word/Editor/CollaborativeEditing.js` `OnCallback_AskLock`); later values, the open cell and the selection stay.

If no answer comes within ten seconds, nobody has refused, and the value stays.

A yes can also come too late: the other person has already saved and left the cell, so the relay rightly gives it away,
and their value reaches the engine between its question and the yes. The engine would put that value into the sheet only
with its next save (`cell/api.js` `_onSaveCallbackInner`), over the person's own, and send the own one afterwards: both
would keep seeing different values. Before it asks, the engine checks for such waiting changes
(`cell/model/CollaborativeEditing.js` `getLockIntersection`), but not when the yes arrives. `refused-cell.ts` checks again
then and treats the yes as a refusal, for every change that needs a lock, such as Delete or pasting. The engine does not
count the lock as its own; the relay gets it back as soon as the engine has put the waiting change into the sheet.

The check is the engine's own, so it also refuses what does not contradict: a value in a sheet someone has just renamed,
or a row inserted while someone else's new row is on its way. The relay refuses both as well while the other person still
holds the lock.

Text documents and presentations have no such check. Tried with the same order of messages (typing, bold, alignment,
font size; moving, typing in and deleting a shape), both copies ended up the same.

Undo in a spreadsheet asks for no lock at all. While someone else is typing in one of the cells of the last step,
`locked-undo.ts` leaves the step as it is and tells the app. It works out where the cells are now on copies, the way the
engine does when it undoes (`common/collaborativeHistory.js` `CommuteRelated`): `GetReverseOwnChanges` itself changes the
history, formulas included, and can run only once per step.

Steps that move, insert or delete cells, and the format of whole rows or columns, are undone without that check. And if
the other person starts typing while the undo is already on its way, the check comes too early. In these cases the
copies can differ.

One gap is left: while an engine is saving, it asks for locks only afterwards (`common/docscoapi.js` `askLock`). A
value that is finished before the relay's yes to the save arrives goes out without a lock, and if someone else types
in the same cell at that moment, both can keep seeing different values.

That takes typing a cell faster than one round trip to the server.

An engine that comes back after a lost connection announces the cells it still holds. There the rule is
DocsCoServer's, which compares only if a key is already taken: nobody has to reopen the document because someone else
began in that cell meanwhile.

Then both hold the cell, and if both leave it at the same moment, each keeps seeing their own value.

## One saves at a time

Before it sends changes, the engine asks for the save lock. When it gets it, it first takes in the others' changes and
then sends its own (`common/apiBase.js` `_onSaveCallback`). The relay gives the lock to one person at a time, as
DocsCoServer does (`isSaveLock`, `lockSave`), so every change builds on all earlier ones.

If two could send at once, both changes would build on the same old text, each copy would apply them in a different
order, and the paragraphs would end up in a different order for each person.

The lock (`src/collab/save-lock.ts`) is free again

- after the last part of `saveChanges`, or when the save had nothing to send (`unLockDocument` with
  `isSave`) or was given up (`unSaveLock`);
- when its holder leaves, loses the connection, comes back or signs in again;
- when the relay refuses the save (a full log, a failed write to the database, a save too late);
- 60 seconds after it was given, or after the newest part of a save that is not finished (`SAVE_LOCK_MS`,
  DocsCoServer's `expire.saveLock`).

  The relay notices this when the next person asks, so an engine that hangs holds the others up for a minute at most;
- after a restart: it is not in the database.

A save too late is refused with error 4004, like a reconnection after someone else changed the document
([Losing the connection](collaboration-saving.md#losing-the-connection)): its engine has to reopen the document, because its change builds on
a text that is gone.

That happens if someone else took over the lock after the 60 seconds and is still saving or has saved, or if a
connection broke while its engine was saving, the changes never arrived, and the engine sends them again
(`common/docscoapi.js` `_reSaveChanges`) after someone else has saved.

If they did arrive, the relay acknowledges them, whoever has saved since
([Losing the connection](collaboration-saving.md#losing-the-connection)). An undo counts too, although it brings no changes: its
`deleteIndex` would cut what the others have saved.

An engine that has not switched yet, because it came back or did not answer in time, gets `drop` instead of the error
once someone else has saved, with the same result ([Waiting for the first editor](#waiting-for-the-first-editor)).
DocsCoServer drops such a save only while someone else holds the lock, and otherwise takes it.

The same goes for `unLockDocument`: when someone joins, an engine that was alone until then names the end of its own
changes as `deleteIndex`, even if it takes nothing back (`common/apiBase.js` `_unlockDocument`).

A newcomer waits for that, so they can have saved before it arrives only if the engine is late
([Waiting for the first editor](#waiting-for-the-first-editor)); nobody waits for someone who only reconnects. Either
way their change stays in the log.

If the engine did take something back, it has to reopen the document: a late one gets `drop`, any other gets error
4004.

The refused engine has received the others' changes but never applies them.

Its editor counts them all the same and saves what is left once ([Losing the connection](collaboration-saving.md#losing-the-connection)), so
the relay remembers how much of the log the copy really holds (`refuseSave`): if it lacks a change, that save gets 409
while others are editing or once a saved version holds the change, and otherwise the session keeps waiting with the
changes the copy lacks.

After a refused `unLockDocument` the copy counts as holding nothing, as for a late engine. If the engine loses the
connection and comes back, it is refused again.

A few rare cases go unnoticed, as they did without the lock:

- An engine is back while nobody else is editing. Someone else comes back too and saves, but the first connection
  breaks again before the changes that engine sends again arrive: the next attempt is taken.

  If others were editing when it came back, it is refused.
- An engine is overtaken after the 60 seconds, still receives the other's change, and then loses the connection:
  after it is back, its old save is taken.
- A save in several parts stops before its last one, and someone else saves next. The engines apply the parts only
  with the last one (`common/docscoapi.js` `_onSaveChanges`), so that change does not build on the parts the log
  already holds.

  If the first engine goes on, it is refused.
- The relay has taken a save, but its answer is lost with the connection, and before the engine is back, the others
  store a version with these changes and all leave: the engine continues in a new session on that version and sends
  the changes again, and the document holds them twice.
- The connection breaks more than once, and someone else saves between two breaks, before the relay has heard which
  length the engine knows: the relay then cannot tell whether an answer is missing.

  Changes sent again may be in the log twice, or a new change with the same text as the one before counts as arrived.

Refused the lock, an engine asks again after about 40 ms (`common/apiBase.js` `_autoSave`), or after a second if it is
sending its changes again after a reconnect (`common/docscoapi.js` `_onAuth`), so the lock costs little on a fast
line.

On a slow one its holder keeps it for one round trip, from the relay's yes to the changes, and the others wait that
much longer.

The lock orders what the relay gets, not what an engine has not sent yet. If two people start typing in
the same paragraph at the same moment, the engine applies the other's change after its own unsent one, and the copies
can still differ until the page is reloaded.
