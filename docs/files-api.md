---
title: "Files API"
description: >-
  The HTTP API of Schreibzeug by area: access tokens, errors, files, versions, sharing, signature requests, links from
  other apps and archives.
---

# The files API { #files-api }

For developers and operators who connect another program. Everything is under `/api`; bodies are JSON unless stated
otherwise.

## First steps { #api }

1. In the app, open **Settings → Access tokens** and create a token.
2. Send it as `Authorization: Bearer sz_…`.
3. Call for example `GET /api/nodes?parent=root`.

A request needs a session or a personal access token and acts for its user ([Accounts](accounts.md),
[access tokens](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md#access-tokens)).

- **Read-only token:** only `GET`, `HEAD` and `OPTIONS`; anything else answers `403 token_read_only`.
- **Locked account:** `403 account_locked`.

These routes need neither:

- **Always open:** `/health`, `/info`, Better Auth's `/auth/*` and `GET /invites/:token`.
- **Link alone:** the routes under `/sign/:token` ([signing](#signing-routes)).
- **Token from Kontext only:** `DELETE /sessions` ([Kontext](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/kontext-internals.md#tokens-from-kontext)).

**Areas:** [errors](#errors) · [limits](#limits) · [files](#nodes) · [trash and search](#trash-and-search) ·
[upload and save](#content) · [versions](#versions) · [sharing](#shares) · [signing](#signing-routes) ·
[links from other apps](#opening-a-file-from-another-app) · [archive](#saving-to-an-archive)

## Errors { #errors }

Errors are `{ "error": { "kind", "message" } }`.

| `kind` | Status |
|---|---|
| `invalid` | 400 |
| `unauthorized` | 401 |
| `forbidden` (the role is not enough) | 403 |
| `not_found` | 404 |
| `name_taken`, `conflict` | 409 |
| `link_expired` (only `POST /files/import`) | 410 |
| `too_large` | 413 |
| `not_a_folder` | 422 |
| `too_many_requests` (only `/sign/:token`) | 429 |
| `internal` | 500 |
| `upstream_failed` (`POST /files/import` and `/files/:id/archive`) | 502 |
| `upstream_refused` (only `/files/:id/archive`) | 502 |

### Codes and messages { #error-codes }

An expected error also carries a `code` that names its message, such as
`{ "kind": "name_taken", "code": "name_taken", "message": "In diesem Ordner gibt es schon etwas mit diesem Namen." }`.
The codes are in `API_MESSAGES` in `packages/files-api`, or are refusals of `packages/pdf-sign`.

The message is German; the web app shows its own words for the code in the interface's language.

- **Cause:** an error that names another one carries it as `cause` (`{ "code", "message" }`), so far only `archive_partly`.
- **No code:** an error such as a request that fails its schema has only the message.
- **Unknown code:** read it as a string and show the message.

## Sizes and roles { #limits }

| Requests | Largest body |
|---|---|
| Uploads: `POST /files`, `PUT /files/:id/content`, `POST /files/:id/media`, `POST /files/:id/archive` | `SCHREIBZEUG_MAX_UPLOAD_MB` |
| Better Auth's `/auth/*` | 64 KB, then `413` before reading it |
| Every other route | 16 MB, then `413` |

Every node in a response carries `role`, what the user may do with it: `owner`, `edit` or `view`.

??? note "Why these limits"
    Bun's own limit is set for the uploads, and Better Auth reads a JSON body in full before it checks who is asking
    (`src/limits.ts`).

## Folders and files { #nodes }

| Route | What it does |
|---|---|
| `GET /nodes?parent=root\|<id>` | A folder: itself, its path and its children (folders first, by name) |
| `GET /nodes/:id` | A node |
| `PATCH /nodes/:id` | Rename (`name`) and/or move (`parentId`, owner only) |
| `GET /shared` | What others have shared with the user, with `ownerName` |
| `GET /storage` | How much space there is ([storage](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md#storage)) |

- **Path of a shared folder:** it starts at the folder that was shared, not at the owner's root.
- **Renaming** needs `edit` on the node and any role on the folder it is in; without that only the case of the name can change ([sharing](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/accounts-internals.md#sharing)).

## Trash and search { #trash-and-search }

| Route | What it does |
|---|---|
| `POST /nodes/:id/trash` | Move to the trash (owner only) |
| `POST /nodes/:id/restore` | Bring back from the trash (owner only) |
| `DELETE /nodes/:id` | Delete an entry of the user's own trash for good; `404` for anything else |
| `DELETE /trash` | Delete the whole trash for good ([trash](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md#trash)) |
| `GET /trash` | What is in the user's own trash |
| `GET /recent` | The user's own files by last change |
| `GET /search?q=` | Search by name, [below](#search) |

### Search { #search }

`GET /search?q=` returns nodes whose name contains `q`, regardless of upper and lower case. It covers the user's own
files and what is in or below what is shared with them.

Files come first, each with `path`, the names of the folders it lies in. At most 51 come back: one more than the 50
shown says the list was cut ([search](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md#search)).

## Upload, create and save { #content }

| Route | What it does |
|---|---|
| `POST /folders` | New folder (`parentId`, `name`) |
| `POST /files` | Upload (multipart: `file`, optional `parentId`) |
| `POST /files/blank` | New file (`parentId`, `name`, `format`: `docx`, `xlsx`, `pptx`, or empty `md` and `txt`) |
| `POST /files/import` | A copy of the file behind another app's link, [below](#opening-a-file-from-another-app) |
| `POST /files/:id/copy` | A copy of the newest version |
| `GET /files/:id/content[?version=n]` | The newest or a given version, as a download |
| `PUT /files/:id/content` | Save: the body becomes a new version |
| `POST /files/:id/media` | Store an image inserted while editing; needs `edit` |
| `GET /files/:id/media/:name` | That image, for everyone who may see the file |
| `POST /files/:id/archive` | Send the newest version to the archive (edit), [below](#saving-to-an-archive) |

### Saving { #save-rules }

- **Shared session:** send `x-schreibzeug-session-save` and `x-schreibzeug-session-member`; `409` if the relay knows the copy to be old ([collaboration](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/collaboration-saving.md#saving)).
- **Role first:** whoever lacks the edit role gets `404` or `403`, whatever state the session is in.
- **`If-Match: "<sha256>"`:** saves only while the newest version has this SHA-256, otherwise `409`; a malformed one gives `400` ([text files](text.md#saving)).
- **While others edit:** without these headers, saving and restoring answer `409` with the code `not_all_saved` until their change is saved, usually a few seconds. Everyone who has the file open then gets your version.

### Copies, downloads and images { #copies-and-images }

- **Download:** with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
- **Copy name:** “… (Kopie).docx”, or “… (Copy).docx” when `Accept-Language` asks for English first, as the web app does.
- **Copy place:** next to the original if the user may add something there, otherwise in their own files.
- **Images:** PNG, JPEG, GIF or BMP, by their first bytes; the answer is their name, `<sha256>.<ext>`.
- **Image access:** only images that were inserted into this file, never another blob by its hash; sent with `nosniff`.

## Versions { #versions }

| Route | What it does |
|---|---|
| `GET /files/:id/versions` | All versions, newest first, each with [who saved it](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md#who-saved-a-version) |
| `POST /files/:id/versions/:number/restore` | Make an older version the newest again (edit) |
| `PATCH /files/:id/versions/:number` | `{ "kept": true }` protects from thinning, `false` releases (edit) |

Restoring creates a new version; the ones in between stay. A kept version is never removed by
[thinning](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md#versions).

## Sharing and links { #shares }

| Route | What it does |
|---|---|
| `GET /nodes/:id/shares` | Who the node is shared with (owner only) |
| `PUT /nodes/:id/shares` | Share with the account behind `email`, or change its `role` (`edit`, `view`) (owner only) |
| `DELETE /nodes/:id/shares/:userId` | Revoke a share (owner only) |
| `GET /nodes/:id/invites` | The node's links that are still valid (owner only, not for read-only tokens) |
| `POST /nodes/:id/invites` | A new link (`role`, `days`: 1, 7 or 30) (owner only) |
| `DELETE /nodes/:id/invites/:token` | Delete a link (owner only) |
| `GET /invites/:token` | What a link shares; **no session needed** |
| `POST /invites/:token/accept` | Accept a link: a share with its role |

`GET /invites/:token` answers `nodeName`, `kind`, `ownerName`, `role` and `expiresAt`. Accepting a link never gives
a weaker role than the user already has.

## Server { #server }

| Route | What it does |
|---|---|
| `GET /health` | `{ "ok": true }` with `200` ([health check](installation.md#the-image)) |
| `GET /info` | Mode and what is set up; **no session needed** |

On the hosted server, `/health` answers `503` with `{ "ok": false, "failed": [...] }`, naming `database`,
`dataDir` or both.

`GET /info` answers `{ "mode": "server" }`, plus:

- **`oidc: { name }`** if a sign-in provider is set up.
- **`embedOrigin`** if a website may show the app in a frame ([Kontext](kontext.md)).
- **`archive: { name? }`** if documents can be [saved to an archive](#saving-to-an-archive).

The local server of the desktop app answers `{ "mode": "local", "rootName" }`
([desktop app](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/desktop-internals.md#files-on-this-computer)).

## Other routes { #other-routes }

| Route | Where it is described |
|---|---|
| `GET /me` | The signed-in user with their account role |
| `/admin/accounts…` | Manage accounts, admins in the app only: [accounts](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/accounts-internals.md#managing-accounts) |
| `GET /tokens`, `POST /tokens`, `DELETE /tokens/:id` | Access tokens, only with a session: [MCP internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md#access-tokens) |
| `POST /files/:id/agent`, `GET /files/:id/outline` | A job for the open editor: [MCP internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md#editing-in-the-open-tab) |
| `GET /agent/:fileId` (WebSocket) | An open editor that accepts jobs: [MCP internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md#editing-in-the-open-tab) |
| `GET /collab/:fileId` (WebSocket) | The editing session of a file: [working together](collaboration.md) |
| `DELETE /sessions` | Kontext signs someone out everywhere: [Kontext internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/kontext-internals.md#tokens-from-kontext) |
| `/mcp` (outside `/api`) | The MCP endpoint: [MCP internals](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/mcp-internals.md#the-endpoint) |

## Requesting signatures { #signing-routes }

What they do: [signatures from others](pdf.md#signatures-from-others). Bodies and answers are the schemas in
`packages/files-api/src/signing.ts`.

### For the owner { #signing-owner }

| Route | What it does |
|---|---|
| `POST /files/:id/signature-requests` | A new request (owner only) |
| `GET /files/:id/signature-requests` | The file's requests, newest first (owner only, not with a read-only token) |
| `GET /signature-requests` | The person's requests over all their files, newest first, without files in the trash; at most 100, ended ones included (not with a read-only token) |
| `GET /signature-requests/:id` | One request; `404` while its file is in the trash (owner only, not with a read-only token) |
| `GET /signature-requests/:id/events` | The request's log, oldest first (owner only, not with a read-only token) |
| `GET /signature-requests/:id/content` | The request's PDF as signed so far (owner only) |
| `POST /signature-requests/:id/mail` | Send a person their link again, `{ signer }`: their place in `signers`, from 0 (owner only) |
| `DELETE /signature-requests/:id` | Cancel an open request; an ended one stays as it is (owner only) |

A request has `id`, `fileId`, the frozen `version`, `status`, `createdAt`, `expiresAt`, `ordered`, and once it is
completed `resultFileId` and, if the audit report is a [file of its own](pdf.md#audit-report), `reportFileId`. In
`signers` it has each person with `name`, `email`, `status`, `signedAt`, `declineReason`, `fields`, `token` and `mail`.
The link to pass on is `<SCHREIBZEUG_URL>/sign/<token>`.

`mail` is `null` unless the server [sends this person's link](server-setup.md#email). Then it is `planned` (in a request in
order, until it is their turn), `sending`, `sent` (the mail server accepted it) or `failed`, and `token` is `null`: no
route gives that link out. Sending goes on after the answer, so read the request again for the outcome.

Sending again answers `409` unless the person's email was sent or failed and they can still sign, `429` above the
[limit](server-setup.md#email), and `400` without a mail server.

`declineReason` is the text the person wrote when declining, up to 500 characters with line breaks; `null` without one.
It is someone else's plain text: escape it before you put it into HTML. It is also `null` for a reason from before the
page said [who reads it](pdf.md#signatures-from-others).

!!! warning "A link signs"
    Whoever has a person's link can sign in their name. Pass it only to them, and keep it out of logs.

Each event of the log has `kind` (`created`, `mailed`, `opened`, `signed`, `declined`, `cancelled` or `expired`), `at`,
`signerName` (whose link it was; `null` for `created`, `cancelled` and `expired`), `ip`, `sha256` (the PDF as it was
then) and `byRequester` (the browser was signed in as the requester). `ip` and `sha256` are `null` where they are not
known, and `ip` always unless the operator turned on [`SCHREIBZEUG_SIGNING_LOG_IP`](server-setup.md#signing-log-ip).

A new request takes:

- **`signers`:** 1–10 of `{ name, email, fields }`, with 1–20 fields each. `email` is optional; without one
  the answer has `""`.
- **`fields`:** `{ page, x, y, width, height }`, as shares of the page as shown.
- **`days`:** 1, 7 or 30.
- **`version`:** the version the person saw.
- **`ordered`:** sign in the order of `signers`, default `false`.
- **`mail`:** the server sends the links to everyone with an `email`, default `false`. Only where `GET /info` has
  `signatureMail`; otherwise `400`. Above 50 emails per account in 24 hours the answer is `429`, and nothing is created.

It answers `400` for a file that is not a PDF or fields the PDF does not take. It answers `409` if a newer version was
saved, or if the file's open editing session holds another version than `version`.

??? note "When the session holds another version"
    The file was then saved from outside the editor the dialog runs in: open the file again.

### With the link { #signing-link }

No session is needed.

| Route | What it does |
|---|---|
| `GET /sign/:token` | What the person learns |
| `GET /sign/:token/content` | The request's PDF, as a download |
| `POST /sign/:token/sign` | Sign with `{ strokes }`; answers `{ completed }` |
| `POST /sign/:token/decline` | `{ reason? }` ends the request; the owner can read the reason |

- **The person learns** `fileName`, `requesterName`, `signerName`, `expiresAt`, their `fields`, `waitingFor`,
  `hasEmail`, `mailed` and `logsIp`.
- **`waitingFor`** is how many before them have yet to sign, in a request in order; no names.
- **`hasEmail`** is whether the requester entered an email address for them; the address itself is not in the answer.
- **`mailed`** is whether the server sent them the link.
- **`logsIp`** is whether the server stores their IP address in the log, or still holds one from when it did.
- **Strokes:** at most 1 MB, 200 strokes and 20,000 points; `409` while others before the person have yet to sign.
- **Signing and declining** must come from a page of this server or a trusted origin.

Every route under `/sign/:token` answers `404` with the same message for a link that does not hold, whatever the
reason. It answers `429` with `Retry-After` when a link or a client address asks too often
([how often](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/pdf-signatures.md#signatures-from-others)).

## Opening a file from another app { #opening-a-file-from-another-app }

Another app can hand over a file with a link, such as an archive's “Öffnen mit Schreibzeug” (open with Schreibzeug)
button. Schreibzeug edits a copy in the user's files; the original stays in the other app.

1. Set `SCHREIBZEUG_IMPORT_ORIGINS` to the other app's origin ([settings](installation.md#settings-files)).
2. In the other app, enter `https://<schreibzeug>/open?url={url}&name={name}` as the address.

The link opens `/open?url=<link>&name=<file name>` in the web app, both URL-encoded. The page asks the person to
sign in first if needed, has the server fetch the file (`POST /api/files/import`) and opens the new file in its editor.

### What is fetched { #import-rules }

- **Body:** `url`, optional `name` and `parentId`.
- **Allowed links:** `http(s)`, without a user name or password, exactly on one of the allowed origins. Redirects are not followed.
- **Limits:** 60 seconds, and at most `SCHREIBZEUG_MAX_UPLOAD_MB`, counted as the bytes arrive, not by `Content-Length`.

So nobody can make the server fetch addresses in its own network (`src/files/import.ts`). The file is stored like an
upload.

The name is `name` if it is valid, otherwise the one from the response's `Content-Disposition`, otherwise “Datei”. A
name without a known extension gets the one for the `Content-Type`.

A name that is taken in the folder becomes “Name (2).ext”, “Name (3).ext” and so on.

| Response | When |
|---|---|
| `201` with the new node | Stored |
| `403 forbidden` | The link's origin is not allowed |
| `404 not_found` | `SCHREIBZEUG_IMPORT_ORIGINS` is not set |
| `410 link_expired` | The other app answered `404` or `410`: link expired or file deleted |
| `413 too_large` | Larger than `SCHREIBZEUG_MAX_UPLOAD_MB` |
| `502 upstream_failed` | Not reachable, too slow, a redirect or another error |

## Saving to an archive { #saving-to-an-archive }

A server can be set up with an archive that keeps finished documents as unalterable originals, such as a sent quote or
a signed contract. An example is [Belegt](https://github.com/Speicherstadt/belegt), a self-hosted archive for GoBD
(German record-keeping rules).

Then **File → Save to archive…** (**Save to `<name>`…** with `SCHREIBZEUG_ARCHIVE_NAME`) appears for everyone who may
edit. It is in every editor that can create a PDF: documents, spreadsheets, presentations and PDFs.

The dialog sends the saved version as PDF/A, as **Download as PDF/A** creates it, and, if wanted, the Office file.
It then links each new document in the archive.

Unsaved changes are saved first. That version is then
[kept](https://github.com/Speicherstadt/schreibzeug/blob/main/docs/internals/files-internals.md#versions): thinning
never removes what is in the archive.

### The upload { #archive-upload }

The browser creates the PDF/A and sends it to `POST /api/files/:id/archive` (multipart: `pdf`, `original=true`,
`version`).

The server checks that the PDF starts with `%PDF-` and is at most `SCHREIBZEUG_MAX_UPLOAD_MB`, and takes the original
from the blob store.

It sends each file as its own document to `<archive>/api/dokumente`: multipart field `datei`,
`Authorization: Bearer <SCHREIBZEUG_ARCHIVE_TOKEN>`, 60 seconds each (`src/files/archive.ts`).

- **Key:** redirects are not followed, so it only reaches `SCHREIBZEUG_ARCHIVE_URL`; it never goes to the browser, a response or the log.
- **Right needed:** the key needs “schreiben” (write) in the archive; one that may only read is rejected.
- **Role needed:** edit rather than view, because the version is kept.
- **Twice:** every upload is a new document, even if the same version goes twice.

The archive answers each document with JSON that contains its `id`; its page is `<archive>/dokumente/<id>`. The
browser gets `{ "version", "documents": [{ "kind": "pdf" | "original", "name", "id", "url" }] }`.

| Response | When |
|---|---|
| `201` | In the archive; the version is kept |
| `400 invalid` | Nothing selected, or the body is not a PDF |
| `403 forbidden` | The user may only view the file |
| `404 not_found` | No access to the file, or `SCHREIBZEUG_ARCHIVE_URL` and `_TOKEN` are not set |
| `409 conflict` | Someone saved a newer version meanwhile; saving again sends that one |
| `413 too_large` | Larger than `SCHREIBZEUG_MAX_UPLOAD_MB`, or the archive answered `413` |
| `502 upstream_refused` | The archive answered `401` or `403`: the server's manager has to check the key |
| `502 upstream_failed` | Not reachable, too slow, a redirect, an answer without `id`, or another error |

If the PDF went through and the original fails, the message says that the PDF is in the archive (code
`archive_partly`, with the original's error as `cause`), and the version is kept.
