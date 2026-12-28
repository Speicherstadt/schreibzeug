---
description: >-
  How the Schreibzeug server stores folders, files and versions in SQLite and a data folder:
  trash, search, the files API, templates and tests.
---

# Files { #files }

`apps/server` stores folders and files and every version of a file. It is a Hono app on
Bun (`src/app.ts`) over SQLite (`bun:sqlite` with Drizzle, `src/db/schema.ts`) and a folder of
blobs; both live in the data folder, so whoever copies that folder backs up everything.

SQLite instead of PostgreSQL: one process and one folder to run, nothing else to install,
the same database the desktop app can use locally, and the same choice as
firsttris/sekretaer, which Schreibzeug is meant to join. While several people are editing,
their changes go through the relay, which writes each message of changes to the database as
well ([Collaboration](collaboration.md#restarting-the-server)): about one a second per person and a
save every few seconds, which one writer at a time handles easily. `bun:sqlite` is synchronous, so the
repository functions are too: a function that does not wait (`await`) is not interleaved with
other requests, and a transaction must not wait (`src/db/database.ts`).

## Data { #data }

| Table | What it contains |
|---|---|
| `nodes` | Folders and files in a tree (`parent_id`, `null` is the root of the owner's files, `owner_id`, who they belong to; see [Accounts](accounts.md)). A file has `mime`, `size` and its newest `version`. |
| `versions` | The saved states of a file, [thinned out with age](#versions): number, size, the SHA-256 of their bytes, `kept` if someone wanted to keep it, and who saved it (`author_id`, `author_deleted`, `via_token`). |
| `media` | Which image belongs to which file: the file and the SHA-256 of an image that was inserted into it while editing. |
| `shares` | Who else may open a node, with `edit` or `view`; see [Accounts](accounts.md#sharing). |
| `invites` | Links that share a node: a random token, the role, when it expires. |
| `pending_shares` | Shares with an address that has no account yet, taken over at its first sign-in; see [Accounts](accounts.md). |
| `signature_requests`, `signature_signers`, `signature_fields` | [Signatures from others](pdf.md#signatures-from-others): a request over a frozen version of a PDF (its SHA-256 and the SHA-256 of its signed copy so far, status, deadline, the new file at the end), its people with their link, and their fields as shares of the page |
| `access_tokens` | Personal access tokens for MCP clients: only their SHA-256, name, scope, expiry, last use; see [the MCP server](mcp.md#access-tokens). |

The bytes live in the blob store (`src/blobs.ts`), under `data/blobs/ab/abcdef…` by their
SHA-256: the same bytes are stored only once, and a blob is written under a temporary
name and renamed, so a crash never leaves half a blob under a real
key. Images inserted into a document while editing go there too,
named after their hash (`src/files/media.ts`), and `media` records which file
each was inserted into; after saving, the Office file contains them itself.

Names are unique per folder (at the top level per owner), regardless of
upper and lower case, as on macOS and Windows (a partial unique index on
`name_key` among the nodes outside the trash; the server keeps `name_key` as the name in
lower case, because SQLite's own `lower()` only knows ASCII and would let “Übersicht” and “übersicht”
stand side by side). Times are stored in milliseconds. Names may contain neither
`/ \ : * ? " < > |` nor control characters, so that every file can be downloaded under
its name on every system (`packages/files-api/src/schemas.ts`).

Saving adds a version. Simultaneous saves of a file lock its row and
get consecutive numbers.

## Versions { #versions }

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
everyone who may edit), and every version that was [saved to an archive](#saving-to-an-archive):
the invoice that was sent, the signed contract. With `SCHREIBZEUG_VERSIONS=all` every version
stays ([Installation](installation.md#settings)).

While a file has an open editing session, the version the session began at stays too: whoever
joins loads that one ([Collaboration](collaboration.md#joining-a-session)). Once the session has
ended, the next save thins it out like any other.

The row of a thinned-out version disappears right away; its bytes stay in the blob store until
collection (`src/blob-collection.ts`), which runs every six hours and removes the blobs
that no version, no image and no signature request refers to and that were stored more than an hour ago. A
save stores its bytes before it writes their row, and storing bytes that already exist
renews their time, so collection never takes the blob of a save in progress. Collection reads the
time when it lists the blobs and hands it to the removal, which checks it again while it holds the
blob's lock, the same one that storing holds: bytes stored again in between are kept. The hour counts from
storing, not from thinning: the blob of an old version goes with the next collection, which is why
the [backup](installation.md#backups) checks its blobs.

Collection also removes the temporary files (`blobs/.tmp-…`) that a save leaves behind when the
process ends between writing the bytes and renaming them (kill, out of memory, power failure). Only
those last written more than an hour ago go, so a save that is still writing is never touched.
Collection tries every blob and every file on its own: one that cannot be removed (for example a file
of another owner after a restored backup) is logged by name with its error, together with the number
removed, and the rest are still collected on that run.

### Who saved a version { #version-authors }

Every version records the account that saved, created, uploaded, imported, copied or restored it
(`author_id`), and whether that came with a [personal access token](mcp.md) (`via_token`), as
from an MCP client, rather than from the app. In shared editing that is the person whose editor saved; an edit an MCP
client makes in an [open tab](mcp.md#editing-in-the-open-tab) is saved by that tab, so it shows as
the person. Versions saved before the migration `0008_version_authors` have no author. When an account
is [deleted](accounts.md#deleting-an-account), its versions in files that stay, transferred or other
people's, lose their `author_id`, and `author_deleted` says why.

`GET /files/:id/versions` gives each version `author: { name?, deleted?, token }`. The name is only there
for whom the account is visible anyway: the person themselves, and everyone with the file as long
as that account may still open it (they meet in the editor, the owner sees it under *Share*). Once
its access is gone, the dialog says “Jemand ohne Zugriff” (someone without access) instead, and “Gelöschtes Konto” (deleted account, `deleted: true`) for an
account that no longer exists (`src/files/version-authors.ts`).

### Looking at a version { #looking-at-a-version }

The versions dialog shows day and time, author and size of each version. *View* opens one read-only in the
editor at `/edit/:id?version=n`: the page loads that version's bytes
(`GET /files/:id/content?version=n`, for everyone who may look at the file), joins no editing
session and takes no jobs from an assistant, so it saves nothing; *Make a copy* is not in its
*File* menu, since a copy is made of the newest version. A bar above it names the version and
offers *Restore* (for those who may edit, `POST /files/:id/versions/:number/restore`) and *To
the current version*; both open the newest version, and after restoring a short notice says which
version was restored. The bar has the focus when the page opens, so a screen reader starts there. The
link of the current version opens the editor as usual, and a version that does not exist (thinned
out, an old link) says so at once, below the same bar. While the view is open, the dialog marks
that version as shown. There is no comparison of two versions.

## Trash { #trash }

When a node is moved to the trash, it and everything below it get `trashed_at` with the same
time, and it is marked as `trash_root`. Everywhere else, “not in the trash” is then a
single column. The trash lists the roots; restoring one brings back what went into the trash with
it, while what was already there before stays in the trash. A
restore fails if the old folder is itself in the trash or the name
has been taken again.

From the trash, the owner deletes an entry for good (`src/files/trash.ts`), or everything in it with
*Empty trash*; the app asks first, and there is no way back. The rows go at once, with everything
below the node: versions, images, shares, links and signature requests (a signed PDF is a file of its
own and stays). The bytes go with the next [collection](#versions). What was in the trash on its own
before its folder stays there and takes the deleted folder's place. A backup made before still holds
the files.

By default nothing leaves the trash on its own. With `SCHREIBZEUG_TRASH_DAYS=30` the server deletes, in
every account, what has been in the trash for more than 30 days; it looks every six hours, before the
collection ([Installation](installation.md#settings)). The app does not announce this, so tell the
people who use the server. The MCP server has no tool for deleting for good.

## The file list { #file-list }

Every list of files (a folder, *Recent*, *Shared with me*, the trash and the search) is the same
table (`apps/web/src/files/node-table.tsx`). A click or Enter on the head of *Name*, *Modified* or
*Size* sorts by that column; a second one turns the order round. A new column starts where people
look first: names A to Z, the newest, the largest. Folders stay on top, and names sort as people
read them (“Offer 9” before “Offer 10”, upper and lower case together). The head of the sorted
column carries `aria-sort`, and a screen reader hears the new order. Each list remembers its own
order in the browser (`schreibzeug.sort.folder`, `.recent`, `.shared`, `.trash`, `.search`), so
*Recent* sorted by name stays *Recent* everywhere else. Until something is chosen:

- a folder is A to Z, as the server sends it;
- *Recent* and the trash are newest first;
- *Shared with me* keeps the server's order (the newest share first) and the search too (files
  before folders, the newest first); no column is marked.

Where the list is narrow, as on a phone or on an upright tablet beside the navigation, the size and then the
date have no column, so that the name keeps its room. A menu next to the heads then chooses the column
and the direction; its button shows the order (“Size ↓”).

At the end of a row, *Share* is a button of its own for the owner on a server; everything else is in the menu
“…”, as far as the role allows: *Download* (the newest version in its format) and *Make a copy*
(`POST /files/:id/copy`, below) for anyone who may look at a file, then *Rename*, *Move*,
*Versions* and *Move to the trash*. In the trash a row has two buttons instead, *Restore* and *Delete
for good*. A folder is neither downloaded nor copied. A line above the list
names the copy, and says when it went into the user's own files because they may not add to the
folder; moving to another folder or to the trash, restoring and deleting for good are confirmed there too.
When a row leaves the list this way, the focus goes on to the next row, or after the last one to the note that
stands in place of the empty list.

A failed copy, download, move to the trash, restore or deletion for good shows above the list as an
alert naming the entry, and so does a failed *Empty trash*. It stays in view while the list scrolls (not in a very
low window, as at 400 % zoom, where it would leave no room for the list), and
goes when it is closed, when an action of a row (other than *Share* and *Versions*), a new folder or file
(other than an upload) or *Empty trash* that was started after the failure succeeds, or when another folder is
opened. Closing it puts the focus on the row it was about, or else on the first one, or on the note of an empty list; after a
failed *Empty trash*, on the trash page as a whole. A failed move or renaming says so in
its dialog. If the entry is gone by then, or the dialog was already closed, it says so above the list, as long as
that list is still open. The same goes for a new folder or file whose dialog was closed before the answer; if it
succeeds then, nothing opens and the line above the list says that it was created (while another dialog is open, once
that closes). When an entry is gone, the focus
goes on to the next row, after a failed copy too.

If the browser was online when a request to create, copy, move, rename, trash, restore from the trash or delete was
sent, but no answer came back, the message says that it may have worked (`wasLost` in `apps/web/src/api/lost.ts`),
and the list loads again to show what holds. While the dialog for a new entry or for renaming is open, it says so
there; a move says so in its dialog and above the list, because the dialog may go with its row. If the server refuses a
second try into the same folder, the alert above the list goes, unless a try into another folder may have worked.

*Make a copy*, a new file and the file's name in the editor say it too (`sending` in the same file), and the lists
load again. As long as it is open which name holds, the editor also sends the old name when someone types it again;
Escape sends nothing.

An alert that appears above the list while a dialog is open is put in again when the dialog closes, because a screen
reader does not reach the page behind it. The alert scrolls into view, unless someone is typing in a field of the
page, and shortens a long name in the middle, so that the reason stays readable on a phone.

If a list that is already shown cannot be loaded again because the server is away or the browser is offline, a quiet
note says that it is not up to date (`ListFailure` in `apps/web/src/files/page.tsx`), also in the search. A refusal by
the server is an alert, and so is a list that never loaded because the server is away; while the browser is offline,
such a list says that it is loading.

The dialog for moving always names the folder it would move to. If a folder cannot be loaded, it says why in place
of the list and, unless the folder is gone, offers another try; without a network the folder loads by itself once it is back.

When the server cannot be reached, uploading, creating, renaming, moving, copying, deleting and restoring
(a version too) do not wait for it and say so at once; an open dialog keeps what was typed or chosen, and nothing is sent
later on its own. The same goes for downloading, keeping a version, sharing, invite links, access tokens,
managing accounts and signing out (`networkMode` of the mutations in `apps/web/src/main.tsx`), and for converting
an older format and saving to an archive, which first ask the server for the current state (`askNow` in
`apps/web/src/api/files.ts`); an upload does not go through TanStack Query (`use-upload.ts`). A list of shares,
links, tokens, accounts or versions that cannot be loaded again stays and says that it was not updated; a
section of the settings that could not load yet gives the reason (`apps/web/src/ui/not-loaded.tsx`); “Accounts”
is missing until the app knows that the person is an admin. On this computer and in the demo the list needs no
network.

With a mouse the buttons of a row show on hover and focus; on a touch screen they are always there.
The menu of a row near the bottom of the window opens upwards.

## Search { #search }

The field at the top of the file pages (`apps/web/src/files/search-field.tsx`, the key `/` puts
the cursor there) searches by name from the second character on, once typing pauses for a
quarter of a second, or at once on Enter; a word still being composed with an input method
(Japanese, Chinese, …) waits until it is confirmed. The term is in the address, `/search?q=…`, so Back and reloading keep it;
typing on the search page replaces the address rather than adding a step for every pause. The
hits are shown like the other lists, with where each lies as the second line: from “My files”
or, for what others shared, from “Shared with me” down to its folder (`path` of
`GET /search`, `apps/server/src/files/search.ts`, the same path as `GET /nodes` shows).
A line under the title, which screen readers announce, says how many were found, or that only
the first 50 are shown (`SEARCH_LIMIT`); while the next search loads, the earlier hits are dimmed. If the
hits cannot be loaded again after an action, they stay below the note or the alert that says so.
Without a hit, a note in place of the list says that no name contains the term.
A path too long for the screen is cut at its start, so the folder stays in view.
Only names are searched, not what is in the files. The local server of the desktop app has
no search; there the field is left out.

## API { #api }

Everything under `/api`; bodies are JSON unless stated otherwise. Every route except `/health`,
`/info`, Better Auth's `/auth/*`, `GET /invites/:token`, the routes under `/sign/:token` (the link alone, [below](#signing-routes)) and `DELETE /sessions` (only with a token
from Kontext, [Kontext](kontext.md#tokens-from-kontext)) needs a session or a
personal access token and acts for its user ([Accounts](accounts.md),
[MCP server](mcp.md#access-tokens)). Errors are
`{ "error": { "kind", "message" } }`, where `kind` is one of `not_found` (404), `invalid`
(400), `unauthorized` (401), `forbidden` (403: the role is not enough), `not_a_folder` (422),
`name_taken` and `conflict` (409), `too_large` (413), `internal` (500), from
`POST /files/import` also `link_expired` (410) and `upstream_failed` (502), from
`POST /files/:id/archive` also `upstream_failed` and `upstream_refused` (502), and from the routes
under `/sign/:token` also `too_many_requests` (429, [below](#signing-routes)). An expected error
also carries a `code` that names its message (`API_MESSAGES` in `packages/files-api`, or a refusal
of `packages/pdf-sign`), such as `{ "kind": "name_taken", "code": "name_taken", "message": "In diesem
Ordner gibt es schon etwas mit diesem Namen." }`: the message is German, and the web app shows its own
words for the code in the interface's language. An error that names another one carries it as
`cause` (`{ "code", "message" }`, so far only `archive_partly`). An error without a code, such as a
request that fails its schema, has only the message. A client reads a code it does not know as a string and
shows the message.

Only the uploads (`POST /files`, `PUT /files/:id/content`, `POST /files/:id/media`, `POST /files/:id/archive`) take bodies up to
`SCHREIBZEUG_MAX_UPLOAD_MB`. Better Auth's `/auth/*` answers a body over 64 KB with `413`
before reading it, and every other route one over 16 MB (`src/limits.ts`): Bun's own limit
is set for the uploads, and Better Auth reads a JSON body in full before it checks who
is asking.

Every node in a response carries `role`, what the user may do with it: `owner`, `edit` or
`view`.

| Route | What it does |
|---|---|
| `GET /nodes?parent=root\|<id>` | A folder: the folder, its path from the root (for a shared folder, from the folder that was shared), its children (folders first, by name) |
| `GET /nodes/:id` | A node |
| `PATCH /nodes/:id` | Rename (`name`; needs edit and the folder it is in, [Sharing](accounts.md#sharing)) and/or move (`parentId`, owner only) |
| `POST /nodes/:id/trash` | Move to the trash |
| `POST /nodes/:id/restore` | Bring back from the trash |
| `DELETE /nodes/:id`, `DELETE /trash` | Delete an entry of the user's own trash for good, or all of them ([Trash](#trash)); `404` for a node that is not an entry there |
| `GET /trash`, `GET /recent` | What is in the trash; files by last change (both only the user's own) |
| `GET /storage` | How much space there is, [below](#storage) |
| `GET /search?q=` | Nodes whose name contains `q`, regardless of upper and lower case: the user's own and what is in or below what is shared with them, files first, at most 51 (one more than the 50 shown says the list was cut); each with `path`, the names of the folders it lies in, [below](#search) |
| `GET /nodes/:id/shares` | Who the node is shared with (owner only) |
| `PUT /nodes/:id/shares` | Share with the account behind `email` or change its `role` (`edit`, `view`) |
| `DELETE /nodes/:id/shares/:userId` | Revoke a share |
| `GET /shared` | What others have shared with the user, with `ownerName` |
| `GET /nodes/:id/invites` | The node's links that are still valid (owner only) |
| `POST /nodes/:id/invites` | A new link (`role`, `days`: 1, 7 or 30) |
| `DELETE /nodes/:id/invites/:token` | Delete a link |
| `GET /invites/:token` | What a link shares (`nodeName`, `kind`, `ownerName`, `role`, `expiresAt`); **no session needed** |
| `POST /invites/:token/accept` | Accept a link: a share with its role, never weaker than one the user already has |
| `POST /folders` | New folder (`parentId`, `name`) |
| `POST /files` | Upload (multipart: `file`, optional `parentId`) |
| `POST /files/import` | A copy of the file behind another app's link as a new file (`url`, optional `name`, `parentId`), [below](#opening-a-file-from-another-app) |
| `POST /files/blank` | New file (`parentId`, `name`, `format`: `docx`, `xlsx`, `pptx`, or `md` and `txt`, which are empty) |
| `GET /files/:id/content[?version=n]` | The bytes of the newest or a specific version, as a download (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`) |
| `PUT /files/:id/content` | Save: the body becomes a new version; from a shared session with `x-schreibzeug-session-save` and `x-schreibzeug-session-member` (409 if the relay knows the copy to be old; the edit role is checked first, so whoever lacks it gets 404/403, whatever state the session is in), see [Collaboration](collaboration.md#saving). With `If-Match: "<sha256>"` only as long as the content of the newest version has this SHA-256, otherwise 409 (the text editor, [Markdown and text files](text.md#saving)); a malformed one gives 400 |
| `GET /files/:id/versions` | All versions, newest first, each with who saved it ([above](#version-authors)) |
| `POST /files/:id/media` | Store an image inserted into the file while editing (PNG, JPEG, GIF, BMP, by its first bytes); answers with its name, `<sha256>.<ext>`. Needs `edit` |
| `GET /files/:id/media/:name` | That image, for everyone who may see the file; only images that were inserted into this file, never another blob by its hash; with `X-Content-Type-Options: nosniff` |
| `POST /files/:id/copy` | A copy of the newest version, named “… (Kopie).docx” (“… (Copy).docx” when `Accept-Language` asks for English first, as the web app does in English), next to the original if the user may add something there, otherwise in their own files |
| `POST /files/:id/versions/:number/restore` | Make an older version the newest again (as a new version; the ones in between stay) |
| `PATCH /files/:id/versions/:number` | `{ "kept": true }` protects a version from [thinning](#versions), `false` releases it again (edit) |
| `POST /files/:id/archive` | Sends the newest version as PDF/A and/or the file itself to the archive and keeps it (edit), [below](#saving-to-an-archive) |
| `GET /health` | `{ "ok": true }` on HTTP 200. On the hosted server, HTTP 503 returns `{ "ok": false, "failed": [...] }` with one or both component names (`database`, `dataDir`). See [Health check](installation.md#health-check). |
| `GET /info` | `{ "mode": "server" }`, with `oidc: { name }` if a sign-in provider is set up, `embedOrigin` if a website may show the app in a frame ([Kontext](kontext.md)), and `archive: { name? }` if documents can be [saved to an archive](#saving-to-an-archive); the local server of the desktop app answers `{ "mode": "local", "rootName" }` ([Desktop app](desktop.md#files-on-this-computer)). **No session needed** |

More routes, described where they belong:

| Route | Where |
|---|---|
| `GET /tokens`, `POST /tokens`, `DELETE /tokens/:id` | Personal access tokens, only with a session ([MCP server](mcp.md#access-tokens)) |
| `POST /files/:id/agent`, `GET /files/:id/outline` | A job for the open editor ([MCP server](mcp.md#editing-in-the-open-tab)) |
| `GET /collab/:fileId` (WebSocket) | The editing session of a file ([Collaboration](collaboration.md)) |
| `GET /agent/:fileId` (WebSocket) | An open editor that accepts jobs ([MCP server](mcp.md#editing-in-the-open-tab)) |
| `DELETE /sessions` | Kontext signs someone out everywhere ([Kontext](kontext.md#tokens-from-kontext)) |
| `POST /files/:id/signature-requests`, `GET /files/:id/signature-requests`, `GET /signature-requests/:id/content`, `DELETE /signature-requests/:id` | Requesting signatures on a PDF, owner only ([below](#signing-routes)) |
| `GET /sign/:token`, `GET /sign/:token/content`, `POST /sign/:token/sign`, `POST /sign/:token/decline` | Signing with a link, without a session ([below](#signing-routes)) |
| `/mcp` (outside `/api`) | The MCP endpoint ([MCP server](mcp.md#the-endpoint)) |

### Requesting signatures { #signing-routes }

What they do is described under [Signatures from others](pdf.md#signatures-from-others). Bodies
and answers are the schemas in `packages/files-api/src/signing.ts`.

| Route | What it does |
|---|---|
| `POST /files/:id/signature-requests` | A request (`signers`: 1–10 of `{ name, email, fields }`, 1–20 fields each as `{ page, x, y, width, height }`, shares of the page as shown; `days`: 1, 7 or 30; `version`: the version the person saw; `ordered`: sign in the order of `signers`, default `false`). Owner only; `400` for a file that is not a PDF or fields the PDF does not take, `409` if a newer version was saved, or if the file's open editing session holds another version than `version` (it was saved from outside the editor the dialog runs in: open the file again) |
| `GET /files/:id/signature-requests` | The file's requests, newest first, each with `ordered` and each person with their link and status. Owner only, not with a token that may only read |
| `GET /signature-requests/:id/content` | The request's PDF as signed so far. Owner only |
| `DELETE /signature-requests/:id` | Cancels an open request; an ended one stays as it is. Owner only |
| `GET /sign/:token` | What the person learns: `fileName`, `requesterName`, `signerName`, `expiresAt`, their `fields`, `waitingFor` (how many before them have yet to sign, in a request in order; no names). **No session needed** |
| `GET /sign/:token/content` | The request's PDF, as a download. **No session needed** |
| `POST /sign/:token/sign` | `{ strokes }`: at most 1 MB, 200 strokes and 20,000 points; answers `{ completed }`, `409` while others before the person have yet to sign. **No session needed**, but a page of this server or a trusted origin |
| `POST /sign/:token/decline` | `{ reason? }` ends the request. **No session needed**, but a page of this server or a trusted origin |

Every route under `/sign/:token` answers `404` with the same message for a link that does not
hold, whatever the reason, and `429` with `Retry-After` when a link or a client address asks too
often ([how often](pdf.md#signatures-from-others)).

## Storage { #storage }

`GET /api/storage` answers how much the user's own files take up and how much space
is left (`src/files/storage.ts`, `src/disk.ts`):

- `usage`: the sizes of their versions, split into `files` (the newest version of every file
  outside the trash), `versions` (the older ones that [thinning](#versions) has left)
  and `trash` (every version of what is in there). These are the sizes of the files: the
  blob store keeps the same bytes only once, so the disk may use less. A shared
  file counts for its owner.
- `disk`: `free` and `total` of the drive the data folder is on (`statfs`; `free` is what
  an unprivileged process may still write, without the blocks reserved for root),
  queried fresh every time; `null` if the system does not say. Every signed-in account sees
  it: they share the drive.
- `uploadLimit`: `SCHREIBZEUG_MAX_UPLOAD_MB` in bytes.

The app shows it at the bottom of the navigation (a bar that turns to the warning colour from 80 % and red from 95 %, like
Kontext's mailbox ring, and what the user's files take up) and in the
settings, split as above (`apps/web/src/storage`,
`apps/web/src/settings/storage-section.tsx`). With less than 1 GB free, or less than the
upload limit if that is larger, a notice above every file page says that saves may soon
fail (`apps/web/src/lib/storage.ts`); a share of the drive would not work, because
5 % of a large one is still plenty. The local server of the desktop app answers the same
route with the drive of its folder and without `usage`, and the app shows only this notice
([Desktop app](desktop.md)).

## Opening a file from another app { #opening-a-file-from-another-app }

Another app can hand over a file with a link, such as an archive's “Öffnen mit Schreibzeug”
(open with Schreibzeug) button. It opens `/open?url=<link>&name=<file name>` in the web app (both URL-encoded);
the page asks the person to sign in first if needed, has the server fetch the file
(`POST /api/files/import`) and opens the new file in its editor. Schreibzeug edits a
copy in the user's files; the original stays in the other app. Whoever manages the archive
enters `https://<schreibzeug>/open?url={url}&name={name}` as the address.

The server only fetches links on an origin from `SCHREIBZEUG_IMPORT_ORIGINS`
([Installation](installation.md#settings)); without the variable the route answers `404` and fetches
nothing. A link must be `http(s)`, without a user name or password, and lie exactly on one of these
origins (`src/files/import.ts`), so that nobody can make the server fetch addresses in its own
network. Redirects are not followed. The download may take 60 seconds
and be at most `SCHREIBZEUG_MAX_UPLOAD_MB` in size, counted as the bytes arrive, not by
`Content-Length`. Then the file is stored like an upload.

The name is `name` if it is a valid name, otherwise the one from the response's `Content-Disposition`,
otherwise “Datei”; a name without a known extension gets the one for the `Content-Type`. If it is taken in the
folder, the file becomes “Name (2).ext”, “Name (3).ext” and so on.

| Response | When |
|---|---|
| `201` with the new node | Stored |
| `404 not_found` | `SCHREIBZEUG_IMPORT_ORIGINS` is not set |
| `403 forbidden` | The link's origin is not allowed |
| `410 link_expired` | The other app answered `404` or `410`: the link has expired or the file was deleted |
| `413 too_large` | Larger than `SCHREIBZEUG_MAX_UPLOAD_MB` |
| `502 upstream_failed` | Not reachable, too slow, a redirect or another error |

## Saving to an archive { #saving-to-an-archive }

A server can be set up with an archive that keeps finished documents as unalterable
originals, such as a quote that was sent or a signed contract, for example
[Belegt](https://github.com/Speicherstadt/belegt), a self-hosted archive for GoBD (German record-keeping rules). Then
the “File” menu of every editor that can create a PDF (documents, spreadsheets, presentations,
PDFs) has the entry “Save to archive…” (`Save to <name>…` with `SCHREIBZEUG_ARCHIVE_NAME`) for
everyone who may edit the file. The dialog sends the saved version as PDF/A, the same
that “Download as PDF/A” creates ([PDF and printing](engine.md#pdf-and-printing)), and, if
wanted, the Office file itself;
afterwards it links each new document in the archive. Changes not yet saved are saved
first, so the archive gets a saved version, and that version is then
[kept](#versions): thinning never removes what is in the archive.

The browser creates the PDF/A and sends it with the version number to
`POST /api/files/:id/archive` (multipart: `pdf`, `original=true`, `version`). The server checks the
PDF briefly (it starts with `%PDF-`, at most `SCHREIBZEUG_MAX_UPLOAD_MB`), takes the original from
the blob store and sends each file as a document of its own to `<archive>/api/dokumente`
(multipart field `datei`, `Authorization: Bearer <SCHREIBZEUG_ARCHIVE_TOKEN>`, 60 seconds each;
`src/files/archive.ts`). Redirects are not followed, so the key only reaches
`SCHREIBZEUG_ARCHIVE_URL`; it never goes to the browser, into a response or into the log. The
archive answers each document with JSON that contains its `id`; its page is
`<archive>/dokumente/<id>`. The response to the browser is
`{ "version", "documents": [{ "kind": "pdf" | "original", "name", "id", "url" }] }`. Every upload
is a new document in the archive, even if the same version goes twice.

Edit rather than view is required, because the version is kept. In the archive the key needs
the right “schreiben” (write); one that may only read is rejected.

| Response | When |
|---|---|
| `201` | In the archive; the version is kept |
| `400 invalid` | Nothing selected, or the body is not a PDF |
| `403 forbidden`, `404 not_found` | The user may only view the file or not at all; `404` also without `SCHREIBZEUG_ARCHIVE_URL` and `_TOKEN` |
| `409 conflict` | Someone has saved a newer version in the meantime; saving again sends that one |
| `413 too_large` | Larger than `SCHREIBZEUG_MAX_UPLOAD_MB`, or the archive answered `413` |
| `502 upstream_refused` | The archive answered `401` or `403`: whoever manages the server has to check the key |
| `502 upstream_failed` | Not reachable, too slow, a redirect, a response without `id`, or another error |

If the PDF went through and the original fails afterwards, the message says that the PDF is in the archive
(code `archive_partly`, with the original's error as `cause`), and the version is kept.

## Templates { #templates }

“New → From template…” (`apps/web/src/files/template-dialog.tsx`) starts a file from a
template:

- **Built in** (`packages/ooxml/src/templates.ts`): a letter following DIN 5008, a quote, an
  invoice with what § 14 UStG (German VAT law) requires of one, a cost calculation (formulas for the totals and
  the tax, euro formats), a project plan and a presentation. They are written there as Office XML;
  square brackets mark what is to be filled in.
- **Your own templates**: every document, spreadsheet and presentation in a folder called
  “Vorlagen” at the top level of the user's files. Nothing else needs to be set
  up, on a server as on the computer.

The new file is the bytes of the template, uploaded under the given name
(`POST /files`); so the API needs nothing of its own for it, and your own template stays as it
is.

## Running it { #running-it }

| Variable | Default |
|---|---|
| `SCHREIBZEUG_DATA_DIR` | `data`: the database `schreibzeug.db`, the blobs in `blobs/`, the generated `auth-secret` and `signing-certificate.p12` |
| `PORT` | `3000` |
| `SCHREIBZEUG_MAX_UPLOAD_MB` | `512` |
| `SCHREIBZEUG_IMPORT_ORIGINS` | not set: no file is fetched from links, [above](#opening-a-file-from-another-app) |
| `SCHREIBZEUG_ARCHIVE_URL`, `SCHREIBZEUG_ARCHIVE_TOKEN`, `SCHREIBZEUG_ARCHIVE_NAME` | not set: nothing is saved to an archive, [above](#saving-to-an-archive) |
| `SCHREIBZEUG_SIGNING_P12`, `SCHREIBZEUG_SIGNING_PASSWORD`, `SCHREIBZEUG_TSA_URL` | not set: PDFs are signed with a self-signed certificate, without a timestamp ([Installation](installation.md#signing-certificate)) |
| `SCHREIBZEUG_OPEN_SIGNUP`, `SCHREIBZEUG_AUTH_SECRET`, `SCHREIBZEUG_TRUSTED_ORIGINS`, `SCHREIBZEUG_TRUSTED_PROXIES` | see [Accounts](accounts.md) |
| `SCHREIBZEUG_URL`, `SCHREIBZEUG_EMBED_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_NAME` | see [Schreibzeug in Kontext](kontext.md#settings) |
| `SCHREIBZEUG_WEB_DIR` | not set: only the API. The built web app (`apps/web/dist`, after `bun run build`), served next to it, so that one address serves app and API (every file with `X-Content-Type-Options: nosniff`, so a browser never takes it for another type); the [desktop app](desktop.md) opens this address |

The image `tristanteu/schreibzeug` (`docker/Dockerfile`) contains the server and the built web app
with its engine, with the data in `/data` (`SCHREIBZEUG_WEB_DIR=/app/web`, port 3000). **Actions →
Release** publishes it on Docker Hub and as `ghcr.io/speicherstadt/schreibzeug` when a
`v*` tag is pushed; to build it yourself, `docker build -f docker/Dockerfile .`
([Installation](installation.md)).

`bun run server` starts it with reload; on startup it applies the migrations in
`apps/server/drizzle`. After a change to the schema,
`bun run --filter @schreibzeug/server db:generate` writes the next migration. drizzle-kit 0.31 puts
the expressions of an SQLite index in quotes like column names; check generated indexes on
expressions (such as `nodes_name_per_parent` in `0000_init.sql`, corrected by hand). It also leaves
out `ON DELETE` of a column added with a reference (`0008_version_authors.sql`, added by hand).

## Tests { #tests }

`apps/server/test/files.test.ts` registers an account and runs the app with `app.request()` and
Hono's typed test client against a real SQLite file: every test file gets
its own temporary data folder (`test/harness.ts`), which is removed afterwards. Vitest runs
on Bun (`bun --bun vitest`), which `bun:sqlite` needs. The E2E server starts on an empty
`e2e/.data`; the screenshots set their dates in its database through a small Bun script
(`e2e/sqlite.ts`), since Playwright runs on Node.
`apps/server/test/media.test.ts` covers images stored while editing, `storage.test.ts`
what `/storage` counts, `units.test.ts` the settings, names and small helper functions.
Templates: `apps/web/src/files/templates.test.ts` (which files count, the names) and
`e2e/templates.spec.ts` (a file from a built-in and from your own template, opened in its
editor). `e2e/files.spec.ts` goes through the file list the way a person does.
The trash: `apps/server/test/trash.test.ts` (deleting for good: who may, what goes and what stays,
very deep folders, the time limit) and `e2e/trash.spec.ts` (the question, the focus, emptying, a
restore that fails). `e2e/table-messages.spec.ts` checks the messages above a list and the focus: with
a long list, with several requests at once, after a failure is closed, after a move, behind a dialog, on a phone
with large text and when only the answer is lost.
`e2e/files-offline.spec.ts` takes the network away before each action: the message, and nothing sent once
it is back. `e2e/offline.spec.ts` does the same for sharing, links, tokens, accounts, versions, downloading,
converting, archiving, signing in and out and the name in the editor's title; `e2e/settings-offline.spec.ts`
and `apps/web/src/settings/not-loaded.test.tsx` check the reason a section of the settings gives, without a
network and when the server refuses. `e2e/move-dialog.spec.ts` checks the dialog for moving (its target, a
folder that does not load, the focus) and what happens when a dialog is closed before the answer or the
entry is gone.
Search: `apps/server/test/shares.test.ts` (what is found, for whom, and the path),
`apps/web/src/files/search.test.ts` (from two characters, the term in the address, the place
of a hit) and `e2e/search.spec.ts` (the field, `/`, Back and reloading, opening a hit, the
focus after the last one).
Opening from a link: `apps/server/test/import.test.ts` against a Bun server on a free
port as the other app (allowed origins, redirects, limits, expired links, names) and
`e2e/open.spec.ts` with a fake archive (`e2e/fake-archive.ts`), including signing in
first. Saving to an archive: `apps/server/test/archive.test.ts` against a fake archive on
a free port (the key only in the Authorization header and never in a response or
in the log, redirects, rejected keys, limits, the original, the kept version),
`apps/web/src/editor/archive.test.ts` (saving first, the steps, the texts) and
`e2e/save-to-archive.spec.ts` with the same fake archive (a PDF/A and the original in the archive,
a rejected key, fonts that do not come).
