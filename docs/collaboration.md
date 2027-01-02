---
title: "Edit documents together in real time"
description: >-
  Work on one document, spreadsheet, presentation or PDF with several people: cursors, comments,
  saving, and what happens when the connection drops.
---

# Collaboration { #collaboration }

Several people edit the same file at the same time, in the browser or the desktop app. You need a
Schreibzeug server, or two windows of the desktop app on one file. Text files are the exception:
they have [no real-time editing](text.md#saving).

## Start working together { #joining-a-session }

1. **Share the file** with a colleague or by link ([Sharing](accounts.md#sharing)), as `edit` or `view`.
2. **Open it.** Everyone who opens it joins the same session and sees the others' changes about a second later.
3. **Comment** in the margin. Answers and resolving reach the others live.

People with `view` follow along but change nothing; they can read comments and switch sheets.

If your right to edit is withdrawn, the file reopens view-only, and your last input may be missing. Signing out
or changing your password closes your editors.

!!! warning "No access"
    If you lose access altogether, what was not saved is only on your screen. Download a copy before you close it.

The second person may wait a moment until the first editor's copy is ready, usually only milliseconds
and at most 45 seconds.

## What you see of the others { #names-over-the-cursors }

The top of the editor shows who else has the file open: a circle with initials for each person, in the color
of their cursor. “+2” stands for two more people. Click the circles for the list of names. An eye marks
people who can only view. Someone with the file open twice appears once, and you are not in the list
yourself. Without a connection, or after the editor has stopped, nobody is shown.

In a text document, each person's name stays above their cursor, in their color. Presentations show
no name labels.

In a spreadsheet, a cell belongs to whoever starts typing in it first. If someone else was faster,
your cell closes and your text is dropped. The same goes if they have already finished, but their value has not reached
you yet.

A cell you are still typing in is not saved on its own: leave it, or press **Save** (Ctrl+S).

## Comments { #comments }

- **Two answers at the same moment** are both kept.
- **Deleting a comment** also takes away an answer that someone writes at the same moment.
- **Slides:** if one person deletes a slide while another moves it, the later action counts. A slide that comes back has lost its comments.
- **A cell holds one comment.** If two people comment on the same empty cell, the second text becomes an answer.
- **A new comment on text** waits until your paragraph is free. If it cannot be added within 10 seconds, the panel says so and keeps the text.
- **In “Final”, “Original” or a mail merge preview,** replies, resolving and deleting wait until you leave that view. Close the document before then, and they are lost.

## Saving { #saving }

The editor saves on its own, a few seconds after every change, and every save is a
[version](files.md#versions) you can go back to.

**Before you leave,** the app saves what is open. If that fails or takes longer than ten seconds, it asks
whether to stay. Closing the tab cannot wait; there the browser asks.

**A new version from elsewhere**, such as a signed PDF, recognized text or a restored version, opens for everyone who
is connected, with a note. What you had typed but not sent yet stays in your tab, and the editor says to download a copy.

**Restoring or uploading** waits until everyone's changes are saved: try again after a few seconds. If that does not
help, open the file and save it. If nobody who may edit has the file open any more, the new version wins over changes
that were still waiting.

## Lost the connection? { #losing-the-connection }

The status line says “Reconnecting…” and the editor accepts no edits. It retries for about 90 seconds,
long enough for a server update.

What you typed just before the break is saved once you are connected again. It can be refused if

- someone else, or another tab of yours, saved the newest version, even before the break;
- someone else has changed the file since;
- someone else who may edit has opened the file since, or you have it open in another tab.

Then the editor says so, and you can download your copy.

Before the server restarts, for an update for example, the open editors save at once. Then the status line says
“Server restarting…” until you are connected again.

!!! warning "Download a copy before you reload"
    If it asks you to reload, something went wrong in the editor, or a save fails: what the server has not taken is
    only in this tab, and what you typed last may be missing. Use **Download copy** in the notice or *File → Download* ([when the editor stops](editors.md#when-the-editor-stops)).

??? note "Why a document sometimes has to be reopened"
    Someone else changed the document while you were away, you were alone in it and everything was saved when the
    connection broke, your right to edit was withdrawn, or the editor stopped after an error. If you only view it,
    also when someone's last words from before a break arrive, or when someone undid something before it.

    The others go on as usual. What had reached the server is there again after **Reload**.

## Limits { #limits }

!!! warning "Unsaved changes are kept for one hour"
    If everyone leaves before a version holds all changes, the server keeps them for an hour (the desktop app only
    while it runs). Open the file within that hour and they are there and get saved. After that they are gone.

- **Very long sessions:** after 100,000 changes or 64 MiB, which one large paste into a spreadsheet can reach, your editor saves and the file opens anew for everyone. Undo does not go back further than that. What the others had not sent by then, such as text in an open cell, is not saved, and their editor says so. If someone else has just changed something, it is your last paste that is not saved, and your editor says so. Whoever sees “Not saved” should download a copy before reloading.
- **Cut and paste** are dropped while the editor makes you wait, and in a paragraph someone else is changing. So are bold and other commands.
- **Same paragraph, same moment:** if two people start typing there at once, the copies can differ until the page is reloaded.
- **Sheets in a spreadsheet:** while someone else adds, renames or deletes one (a new pivot table adds one, too), or writes in the sheet you rename or delete, your change waits for up to ten seconds. If it did not work, the editor says so.
- **A very fast cell entry** can, in rare cases, leave two people with different values in one cell.
- **A broken connection at the wrong moment** can, rarely, leave copies that differ, or insert a change twice. Nobody is told.
- **Track changes:** text you type while the editor waits for someone else's paragraph can get lost. It can also be deleted with a paragraph someone removes.
- **Just before leaving:** if the server has not answered within two seconds, your last words may end up only in an older [version](files.md#versions).
- **Undo** only takes back your own changes.
- **Undo in a spreadsheet:** wait until it has taken effect. Change something first, and it is dropped silently; the old change stays.
- **Undo in a cell someone else is typing in** does nothing, and the editor says so. This does not work for moved cells and for inserted or deleted rows, columns and cells: there, undo can leave two people with different values in that cell.

How it works inside: [relay protocol](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-protocol.md),
[editing in the engine](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-editing.md) and [saving and reconnecting](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-saving.md).
