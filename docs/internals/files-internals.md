<a id="files-internals"></a>

# Files and versions, inside

For developers. For using it, see [Files and versions](https://schreibzeug.app/files.html).

`apps/server` stores folders and files and every version of a file. It is a Hono app on
Bun (`src/app.ts`) over SQLite (`bun:sqlite` with Drizzle, `src/db/schema.ts`) and a folder of
blobs; both live in the data folder, so whoever copies that folder backs up everything.

SQLite instead of PostgreSQL: one process and one folder to run, nothing else to install, the same database the
desktop app can use locally, and the same choice as firsttris/sekretaer, which Schreibzeug is meant to join.

While several people are editing, their changes go through the relay, which writes each message of changes to the
database as well ([Collaboration](collaboration-saving.md#restarting-the-server)): about one a second per person and a save
every few seconds, which one writer at a time handles easily.

`bun:sqlite` is synchronous, so the repository functions are too: a function that does not wait (`await`) is not
interleaved with other requests, and a transaction must not wait (`src/db/database.ts`).

## Data

| Table | What it contains |
|---|---|
| `nodes` | Folders and files in a tree (`parent_id`, `null` is the root of the owner's files, `owner_id`, who they belong to; see [Accounts](https://schreibzeug.app/accounts.html)). A file has `mime`, `size` and its newest `version`. |
| `versions` | The saved states of a file, [thinned out with age](#versions): number, size, the SHA-256 of their bytes, `kept` if someone wanted to keep it, and who saved it (`author_id`, `author_deleted`, `via_token`). |
| `media` | Which image belongs to which file: the file and the SHA-256 of an image that was inserted into it while editing. |
| `shares` | Who else may open a node, with `edit` or `view`; see [Accounts](accounts-internals.md#sharing). |
| `invites` | Links that share a node: a random token, the role, when it expires. |
| `pending_shares` | Shares with an address that has no account yet, taken over at its first sign-in; see [Accounts](https://schreibzeug.app/accounts.html). |
| `signature_requests`, `signature_signers`, `signature_fields`, `signature_events`, `signature_mails` | [Signatures from others](pdf-signatures.md#signatures-from-others): a request over a frozen version of a PDF (its SHA-256 and the SHA-256 of its signed copy so far, status, deadline, the new file at the end), its people with their link, their fields as shares of the page, and [the log](pdf-signatures.md#audit-report) with IP addresses, and [the emails](pdf-signatures.md#links-by-email) with the links |
| `access_tokens` | Personal access tokens for MCP clients: only their SHA-256, name, scope, expiry, last use; see [the MCP server](mcp-internals.md#access-tokens). |

The bytes live in the blob store (`src/blobs.ts`), under `data/blobs/ab/abcdef…` by their SHA-256: the same bytes are
stored only once, and a blob is written under a temporary name and renamed, so a crash never leaves half a blob under
a real key.

Images inserted into a document while editing go there too, named after their hash (`src/files/media.ts`), and `media`
records which file each was inserted into; after saving, the Office file contains them itself.

Names are unique per folder (at the top level per owner), regardless of upper and lower case, as on macOS and Windows
(a partial unique index on `name_key` among the nodes outside the trash; the server keeps `name_key` as the name in
lower case, because SQLite's own `lower()` only knows ASCII and would let “Übersicht” and “übersicht” stand side by
side).

Times are stored in milliseconds. Names may contain neither `/ \ : * ? " < > |` nor control characters, so that every
file can be downloaded under its name on every system (`packages/files-api/src/schemas.ts`).

Saving adds a version. Simultaneous saves of a file lock its row and
get consecutive numbers.

## Versions

The editor saves a few seconds after every change (`AUTOSAVE_DELAY` in
`packages/editor-core/src/session-progress.ts`); so a working day produces hundreds of
versions. After every save and restore, the server thins out the file's older ones
(`src/files/thinning.ts`), as Nextcloud does:

| Age | What stays |
|---|---|
| up to one day | every version |
| up to 30 days | the newest per hour |
| up to one year | the newest per day |
| older | the newest per week |

The newest version always stays, and so does every version someone wanted to keep (“Keep
version” in the versions dialog, `PATCH /files/:id/versions/:number` with `{ "kept": true }`, for
everyone who may edit), and every version that was [saved to an archive](https://schreibzeug.app/files-api.html#saving-to-an-archive):
the invoice that was sent, the signed contract. With `SCHREIBZEUG_VERSIONS=all` every version
stays ([Installation](https://schreibzeug.app/installation.html#settings)).

While a file has an open editing session, the version the session began at stays too: whoever
joins loads that one ([Collaboration](collaboration-protocol.md#joining-a-session)). Once the session has
ended, the next save thins it out like any other.

The row of a thinned-out version disappears right away; its bytes stay in the blob store until collection
(`src/blob-collection.ts`), which runs every six hours and removes the blobs that no version, no image and no
signature request refers to and that were stored more than an hour ago.

A save stores its bytes before it writes their row, and storing bytes that already exist renews their time, so
collection never takes the blob of a save in progress.

Collection reads the time when it lists the blobs and hands it to the removal, which checks it again while it holds
the blob's lock, the same one that storing holds: bytes stored again in between are kept.

The hour counts from storing, not from thinning: the blob of an old version goes with the next collection, which is
why the [backup](https://schreibzeug.app/installation.html#backups) checks its blobs.

Collection also removes the temporary files (`blobs/.tmp-…`) that a save leaves behind when the process ends between
writing the bytes and renaming them (kill, out of memory, power failure). Only those last written more than an hour
ago go, so a save that is still writing is never touched.

Collection tries every blob and every file on its own: one that cannot be removed (for example a file of another owner
after a restored backup) is logged by name with its error, together with the number removed, and the rest are still
collected on that run.

<a id="version-authors"></a>

### Who saved a version

Every version records the account that saved, created, uploaded, imported, copied or restored it (`author_id`), and
whether that came with a [personal access token](https://schreibzeug.app/mcp.html) (`via_token`), as from an MCP client, rather than from the
app.

In shared editing that is the person whose editor saved; an edit an MCP client makes in an
[open tab](mcp-internals.md#editing-in-the-open-tab) is saved by that tab, so it shows as the person. Versions saved before the
migration `0008_version_authors` have no author.

When an account is [deleted](accounts-internals.md#deleting-an-account), its versions in files that stay, transferred or other
people's, lose their `author_id`, and `author_deleted` says why.

`GET /files/:id/versions` gives each version `author: { name?, deleted?, token }`. The name is only there for whom the
account is visible anyway: the person themselves, and everyone with the file as long as that account may still open it
(they meet in the editor, the owner sees it under *Share*).

Once its access is gone, the dialog says “Jemand ohne Zugriff” (someone without access) instead, and “Gelöschtes
Konto” (deleted account, `deleted: true`) for an account that no longer exists (`src/files/version-authors.ts`).

### Looking at a version

The versions dialog shows day and time, author and size of each version.

*View* opens one read-only in the editor at `/edit/:id?version=n`: the page loads that version's bytes
(`GET /files/:id/content?version=n`, for everyone who may look at the file), joins no editing session and takes no
jobs from an assistant, so it saves nothing; *Make a copy* is not in its *File* menu, since a copy is made of the
newest version.

A bar above it names the version and offers *Restore* (for those who may edit,
`POST /files/:id/versions/:number/restore`) and *To the current version*; both open the newest version, and after
restoring a short notice says which version was restored. The bar has the focus when the page opens, so a screen
reader starts there.

The link of the current version opens the editor as usual, and a version that does not exist (thinned out, an old
link) says so at once, below the same bar. While the view is open, the dialog marks that version as shown. There is no
comparison of two versions.

## Trash

When a node is moved to the trash, it and everything below it get `trashed_at` with the same time, and it is marked as
`trash_root`. Everywhere else, “not in the trash” is then a single column.

The trash lists the roots; restoring one brings back what went into the trash with it, while what was already there
before stays in the trash. A restore fails if the old folder is itself in the trash or the name has been taken again.

From the trash, the owner deletes an entry for good (`src/files/trash.ts`), or everything in it with *Empty trash*;
the app asks first, and there is no way back. The rows go at once, with everything below the node: versions, images,
shares, links and signature requests with their log (a signed PDF is a file of its own and stays, and so does an audit
report beside it).

The bytes go with the next [collection](#versions). What was in the trash on its own before its folder stays there and
takes the deleted folder's place. A backup made before still holds the files.

By default nothing leaves the trash on its own. With `SCHREIBZEUG_TRASH_DAYS=30` the server deletes, in every account,
what has been in the trash for more than 30 days; it looks every six hours, before the collection
([Installation](https://schreibzeug.app/installation.html#settings)). The app does not announce this, so tell the people who use the server.

The MCP server has no tool for deleting for good.

<a id="file-list"></a>

## The file list

Every list of files (a folder, *Recent*, *Shared with me*, the trash and the search) is the same table
(`apps/web/src/files/node-table.tsx`). A click or Enter on the head of *Name*, *Modified* or *Size* sorts by that
column; a second one turns the order round. A new column starts where people look first: names A to Z, the newest, the
largest.

Folders stay on top, and names sort as people read them (“Offer 9” before “Offer 10”, upper and lower case together).
The head of the sorted column carries `aria-sort`, and a screen reader hears the new order. Each list remembers its
own order in the browser (`schreibzeug.sort.folder`, `.recent`, `.shared`, `.trash`, `.search`), so *Recent* sorted by
name stays *Recent* everywhere else.

Until something is chosen:

- a folder is A to Z, as the server sends it;
- *Recent* and the trash are newest first;
- *Shared with me* keeps the server's order (the newest share first) and the search too (files
  before folders, the newest first); no column is marked.

Where the list is narrow, as on a phone or on an upright tablet beside the navigation, the size and then the
date have no column, so that the name keeps its room. A menu next to the heads then chooses the column
and the direction; its button shows the order (“Size ↓”).

At the end of a row, *Share* is a button of its own for the owner on a server; everything else is in the menu “…”, as
far as the role allows: *Download* (the newest version in its format) and *Make a copy* (`POST /files/:id/copy`,
below) for anyone who may look at a file, then *Rename*, *Move*, *Versions* and *Move to the trash*.

In the trash a row has two buttons instead, *Restore* and *Delete for good*. A folder is neither downloaded nor
copied.

A line above the list names the copy, and says when it went into the user's own files because they may not add to the
folder; moving to another folder or to the trash, restoring and deleting for good are confirmed there too.

When a row leaves the list this way, the focus goes on to the next row, or after the last one to the note that stands
in place of the empty list.

A failed copy, download, move to the trash, restore or deletion for good shows above the list as an alert naming the
entry, and so does a failed *Empty trash*.

Alerts and confirmations take no room, so no row moves when one comes or goes. They lie at the top of the page, over the
search field, and stay in view while the list scrolls (not in a very low window, as at 400 % zoom, where they would
leave no room for the list; there the page scrolls up to an alert when one comes). A long one also covers the
title and, on a phone, the buttons below it.

If the search field or a button with the focus would be covered, the message moves down to the list. With the keyboard,
a row with the focus comes out from under it; after a click the list stays where it is, so that a second click hits the
same row. A confirmation lets clicks through, as it cannot be closed (`apps/web/src/ui/floating-message.tsx`).

An alert goes when it is closed, when an action of a row (other than *Share* and *Versions*), a new folder or
file (other than an upload) or *Empty trash* that was started after the failure succeeds, or when another folder is
opened.

If one of these, a move, a renaming, a new folder or file, or an action for several entries fails only after its list was
left, the alert shows above the list that is open then, or above the next one if none is, for example in the editor
(`missed-failures.ts`). It takes no focus, waits until an open dialog is closed, and joins an alert that already stands
there. Only the person who started the action sees it, and reloading the page drops it. What succeeded after leaving is
not said; a download still arrives. Versions are not part of this.

Closing it puts the focus on the row it was about, or else on the first one, or on the note of an empty list; after a
failed *Empty trash*, on the trash page as a whole, as long as that page is still open. A failed move or renaming says so in its dialog.

If the entry is gone by then, or the dialog was already closed, it says so above the list.

The same goes for a new folder or file whose dialog was closed before the answer; if it succeeds then, nothing opens
and the line above the list says that it was created (while another dialog is open, once that closes). When an entry
is gone, the focus goes on to the next row, after a failed copy too.

An upload goes on when its folder is left, and back in the folder it says again how many files are left (`uploads.ts`).
Once the last file is through, one alert names all that failed, above the list that is open then or above the next one,
as described. After the session ended, it stands there once the same person has signed in again with the password; the
way through another sign-in service reloads the page and drops it. As long as anything is being uploaded, the browser
asks on every page before the tab closes or reloads. The desktop app shows a dialog (`uploads-hold.tsx`): if everything
arrives while it asks, the window closes; if something fails, the dialog says so. It also asks for failures of any kind
that no list has shown yet. Whoever closes anyway stops the upload. Before a file is sent, its beginning is read
(`use-upload.ts`): a dropped folder, or a file moved or changed since, fails there and is never called perhaps uploaded.

If the browser was online when a request to create, upload, copy, move, rename, trash, restore from the trash or
delete was sent, but no answer came back, the message says that it may have worked (`wasLost` in
`apps/web/src/api/lost.ts`), and the list loads again to show what holds.

While the dialog for a new entry or for renaming is open, it says so there; a move says so in its dialog and above the
list, because the dialog may go with its row.

If the server refuses a second try into the same folder, the alert above the list goes, unless a try into another
folder may have worked.

*Make a copy*, a new file and the file's name in the editor say it too (`sending` in the same file), and the lists
load again. As long as it is open which name holds, the editor also sends the old name when someone types it again;
Escape sends nothing.

An alert that appears above the list while a dialog is open is put in again when the dialog closes, because a screen
reader does not reach the page behind it.

The alert scrolls into view, unless someone is typing in a field of the page, and shortens a long name in the middle,
so that the reason stays readable on a phone.

If a list that is already shown cannot be loaded again because the server is away or the browser is offline, a quiet
note says that it is not up to date (`ListFailure` in `apps/web/src/files/page.tsx`), also in the search.

A refusal by the server is an alert, and so is a list that never loaded because the server is away or the browser is
offline. As long as there is no list, the alert stays while the app asks again; a new search term starts without it.

The dialog for moving always names the folder it would move to. If a folder cannot be loaded, it says why in place
of the list and, unless the folder is gone, offers another try; without a network the folder loads by itself once it is back.
The dialog for choosing the recipients of a mail merge does the same (`apps/web/src/files/folder-walk.tsx`).

When the server cannot be reached, uploading, creating, renaming, moving, copying, deleting and restoring (a version
too) do not wait for it and say so at once; an open dialog keeps what was typed or chosen, and nothing is sent later
on its own.

The same goes for downloading, keeping a version, sharing, invite links, access tokens, managing accounts and signing
out (`networkMode` of the mutations in `apps/web/src/main.tsx`), and for converting an older format and saving to an
archive, which first ask the server for the current state (`askNow` in `apps/web/src/api/files.ts`); an upload does
not go through TanStack Query (`use-upload.ts`).

A list of shares, links, tokens, accounts or versions that cannot be loaded again stays and says that it was not
updated. If it could not load yet, it gives the reason, as do a section of the settings, the number of files before
deleting an account, the signature requests and their log
(`apps/web/src/ui/not-loaded.tsx`); “Accounts” is missing until the app knows that the person is an admin.

On this computer and in the demo the list needs no network.

With a mouse the buttons of a row show on hover and focus; on a touch screen they are always there.
The menu of a row near the bottom of the window opens upwards.

A right click on a row, or Shift+F10 or the menu key with the focus in it, opens the same entries at that point
(`row-menu.ts`), for that row alone, also when several are selected. A row without entries, as in the trash or for a
folder of someone else, leaves the browser its own menu. Dialogs of a row lie in it, so the row ignores keys and
clicks from there.

### Several at once

In a folder (`selectable` of `NodeTable`) rows can be selected (`use-selection.ts`, the rules in `selection.ts`). There
is no route for several nodes: the page sends one request per node, one after the other, and the server checks the
rights of each (`bulk-actions.ts`).

What went through is said above the list. What failed is one alert that names each entry and the server's reason, a
reason shared by several only once; entries whose answer got lost are named as “maybe moved already”. Rows that stay
remain selected for another try, and the focus goes on as after a single row.

Rows of one's own can be dragged onto a folder of the list or of the path (`drag-move.tsx`). Only an own folder takes
them, as `updateNode` in `files/repository.ts` moves only within one owner's files. A folder that refuses still accepts
`dragenter`; otherwise the browser would send the rest of the drag to the page and the refusal would never show.

The bar takes no room of its own, so that no row moves under the pointer: it lies over the heads, which are hidden
meanwhile (sorting waits until the selection is cleared), and stays in view while the list scrolls. While an action
runs with one of the selected entries, it is locked and counts the entries done. What runs is kept outside the list
(`running.ts`): also after the selection was cleared, the dialog closed or the folder left, no second action for several
entries starts with the same ones, and they cannot be dragged.

An entry that leaves the list is no longer selected, also if it comes back, and is not moved by a drag that started
before.

Where a finger is the main pointer nothing is dragged; a long press (`use-long-press.ts`) selects the row instead.

## Search

The field at the top of the file pages (`apps/web/src/files/search-field.tsx`, the key `/` puts the cursor there)
searches by name from the second character on, once typing pauses for a quarter of a second, or at once on Enter; a
word still being composed with an input method (Japanese, Chinese, …) waits until it is confirmed.

The term is in the address, `/search?q=…`, so Back and reloading keep it; typing on the search page replaces the
address rather than adding a step for every pause.

The hits are shown like the other lists, with where each lies as the second line: from “My files” or, for what others
shared, from “Shared with me” down to its folder (`path` of `GET /search`, `apps/server/src/files/search.ts`, the same
path as `GET /nodes` shows).

A line under the title, which screen readers announce, says how many were found, or that only the first 50 are shown
(`SEARCH_LIMIT`); while the next search loads, the earlier hits are dimmed. Without a network they go, and the reason
stands in their place. If the hits of the same term cannot be loaded again after an action, they stay below the note
or the alert that says so.

Without a hit, a note in place of the list says that no name contains the term. A path too long for the screen is cut
at its start, so the folder stays in view. Only names are searched, not what is in the files.

The local server of the desktop app has no search; there the field is left out.

## Storage

`GET /api/storage` answers how much the user's own files take up and how much space
is left (`src/files/storage.ts`, `src/disk.ts`):

- `usage`: the sizes of their versions, split into `files` (the newest version of every file outside the trash),
  `versions` (the older ones that [thinning](#versions) has left) and `trash` (every version of what is in there).

  These are the sizes of the files: the blob store keeps the same bytes only once, so the disk may use less. A shared
  file counts for its owner.
- `disk`: `free` and `total` of the drive the data folder is on (`statfs`; `free` is what an unprivileged process may
  still write, without the blocks reserved for root), queried fresh every time; `null` if the system does not say.

  Every signed-in account sees it: they share the drive.
- `uploadLimit`: `SCHREIBZEUG_MAX_UPLOAD_MB` in bytes.

The app shows it at the bottom of the navigation (a bar that turns to the warning colour from 80 % and red from 95 %,
like Kontext's mailbox ring, and what the user's files take up) and in the settings, split as above
(`apps/web/src/storage`, `apps/web/src/settings/storage-section.tsx`).

With less than 1 GB free, or less than the upload limit if that is larger, a notice above every file page says that
saves may soon fail (`apps/web/src/lib/storage.ts`); a share of the drive would not work, because 5 % of a large one
is still plenty.

The local server of the desktop app answers the same route with the drive of its folder and without `usage`, and the
app shows only this notice ([Desktop app](https://schreibzeug.app/desktop.html)).

## Templates

“New → From template…” (`apps/web/src/files/template-dialog.tsx`) starts a file from a
template:

- **Built in** (`packages/ooxml/src/templates.ts`): a letter following DIN 5008, a quote, an invoice with what § 14
  UStG (German VAT law) requires of one, a cost calculation (formulas for the totals and the tax, euro formats), a
  project plan and a presentation.

  They are written there as Office XML; square brackets mark what is to be filled in.
- **Your own templates**: every document, spreadsheet and presentation in a folder called
  “Vorlagen” at the top level of the user's files. Nothing else needs to be set
  up, on a server as on the computer.

The new file is the bytes of the template, uploaded under the given name
(`POST /files`); so the API needs nothing of its own for it, and your own template stays as it
is.
